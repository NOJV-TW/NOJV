import {
  arg,
  int,
  languages,
  latePenalty,
  list,
  nothingToChange,
  oneOf,
  problemSpecs,
  required,
  str,
  time,
} from "../lib/args";
import type { NojvClient } from "../lib/client";
import { confirm, type Command, type Context, type Values } from "../lib/command";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { resolveProblemRef } from "../lib/problem-ref";

type Exam = Awaited<ReturnType<NojvClient["exams"]["get"]>>;
type ExamChange = Omit<Parameters<NojvClient["exams"]["update"]>[0], "examId">;

const yes = {
  yes: { type: "boolean", description: "Do it; without it, only show what would happen" },
} as const;

const STATUSES = ["all", "upcoming", "running", "ended", "draft"] as const;
const VIOLATION_MODES = ["block", "notify"] as const;
const SESSION_STATES = ["active", "submitted", "idle"] as const;
const ON_OFF = ["on", "off"] as const;

function onOff(values: Values, name: string): boolean | undefined {
  const value = oneOf(values, name, ON_OFF);
  return value === undefined ? undefined : value === "on";
}

function adjustmentRules(values: Values): ExamChange["adjustmentRules"] {
  const rule = latePenalty(values);
  if (rule === undefined) return undefined;
  return rule ? [rule] : [];
}

async function examProblems(client: NojvClient, values: Values) {
  const specs = problemSpecs(values);
  if (!specs) return undefined;
  return Promise.all(
    specs.map(async ({ ref, points }) => {
      if (points === undefined) {
        throw new UsageError(`--problem ${ref} needs points: ${ref}:<points>.`);
      }
      const { problemId } = await resolveProblemRef(client, ref);
      return { problemId, points };
    }),
  );
}

function networkChange(values: Values): ExamChange {
  const allow = list(values, "allow-ip");
  const allowlist = str(values, "allowlist");
  if (allowlist !== undefined && allowlist !== "off") {
    throw new UsageError("--allowlist only takes off. Use --allow-ip to set addresses.");
  }
  if (allow && allowlist === "off") {
    throw new UsageError("Use either --allow-ip or --allowlist off.");
  }
  return {
    pageLockEnabled: onOff(values, "page-lock"),
    ipBindingEnabled: onOff(values, "ip-binding"),
    ipViolationMode: oneOf(values, "violation-mode", VIOLATION_MODES),
    ...(allow ? { ipWhitelistEnabled: true, ipWhitelist: allow } : {}),
    ...(allowlist === "off" ? { ipWhitelistEnabled: false, ipWhitelist: [] } : {}),
  };
}

function printExam(ctx: Context, exam: Exam): void {
  ctx.out(`${exam.title}  [${exam.status}]  ${exam.id}`);
  ctx.out(`Course     ${exam.courseId}`);
  ctx.out(`Starts     ${localTime(exam.startsAt)}`);
  if (exam.dueAt && exam.dueAt !== exam.endsAt) ctx.out(`Due        ${localTime(exam.dueAt)}`);
  ctx.out(`Ends       ${localTime(exam.endsAt)}`);
  if (exam.latePenalty) ctx.out(`Late       ${JSON.stringify(exam.latePenalty)}`);
  ctx.out(`Languages  ${exam.allowedLanguages.join(", ") || "-"}`);
  ctx.out(`Cooldown   ${String(exam.submitCooldownSec)}s`);
  ctx.out(
    `Students   ${String(exam.registeredCount)} entered of ${String(exam.totalStudents)}`,
  );
  printNetwork(ctx, exam);
  ctx.out();
  printProblems(ctx, exam);
}

function printNetwork(ctx: Context, exam: Exam): void {
  ctx.out(`Page lock  ${exam.pageLockEnabled ? "on" : "off"}`);
  ctx.out(
    `Allowlist  ${exam.ipWhitelistEnabled ? exam.ipWhitelist.join(", ") || "(empty)" : "off"}`,
  );
  ctx.out(`IP binding ${exam.ipBindingEnabled ? "on" : "off"}`);
  ctx.out(`Violations ${exam.ipViolationMode}`);
}

function printProblems(ctx: Context, exam: Exam): void {
  ctx.out(
    table(
      exam.problems.map((p) => ({ ...p, id: p.problemId })),
      ["letter", "id", "title", "points"],
    ),
  );
  ctx.out(
    `Total ${String(exam.totalPoints)} points, grading revision ${String(exam.gradingRevision)}`,
  );
}

async function resolveStudent(client: NojvClient, id: string, username: string) {
  const { items } = await client.exams.candidates({ examId: id });
  const match = items.find((c) => c.username === username);
  const userId = match?.userId;
  if (!match || !userId) {
    throw new CliError(
      `No signed-up student ${username} in this exam's course.`,
      EXIT.error,
      "not_found",
    );
  }
  return { ...match, userId };
}

const problemOption = {
  problem: {
    type: "string",
    multiple: true,
    description: "A problem and its points, in exam order",
  },
} as const;

const settingsOptions = {
  title: { type: "string", description: "Exam title" },
  summary: { type: "string", description: "Description shown to students" },
  starts: { type: "string", description: "Start time" },
  due: {
    type: "string",
    description: "Deadline before --ends after which the late penalty applies",
  },
  ends: { type: "string", description: "End time; a date alone means 23:59 that day" },
  languages: {
    type: "string",
    description: "Allowed languages, comma-separated (default all)",
  },
  cooldown: { type: "string", description: "Seconds between submissions" },
  "late-penalty": {
    type: "string",
    description: "Penalty after --due: none, flat:<percent> or daily:<percent>",
  },
} as const;

const createNetworkOptions = {
  "page-lock": { type: "string", description: "Keep students on the exam page: on or off" },
  "ip-binding": {
    type: "string",
    description: "Bind each student to their first IP: on or off",
  },
  "allow-ip": {
    type: "string",
    multiple: true,
    description: "Allow only these addresses or CIDR ranges",
  },
  "violation-mode": {
    type: "string",
    description: "On an IP violation: block, or notify staff only",
  },
} as const;

const networkOptions = {
  ...createNetworkOptions,
  allowlist: { type: "string", description: "off removes the IP allowlist" },
} as const;

const networkCreateUsage =
  "[--page-lock on|off] [--ip-binding on|off] [--allow-ip <cidr>]... [--violation-mode block|notify]";

function settingsChange(values: Values): ExamChange {
  return {
    title: str(values, "title"),
    summary: str(values, "summary"),
    startsAt: time(values, "starts"),
    dueAt: time(values, "due", { endOfDay: true }),
    endsAt: time(values, "ends", { endOfDay: true }),
    allowedLanguages: languages(values),
    submitCooldownSec: int(values, "cooldown", { min: 0 }),
    adjustmentRules: adjustmentRules(values),
  };
}

export const examCommands: Command[] = [
  {
    path: ["exams", "list"],
    summary: "Exams in your courses with their times and status",
    usage: "[--course <courseId>] [--status all|upcoming|running|ended|draft]",
    options: {
      course: { type: "string", description: "Only this course's exams" },
      status: { type: "string", description: "all, upcoming, running, ended or draft" },
    },
    async run(ctx, values) {
      const course = str(values, "course");
      const result = await (
        await ctx.client()
      ).exams.list({
        status: oneOf(values, "status", STATUSES) ?? "all",
        ...(course ? { courseId: course } : {}),
      });
      ctx.out(
        table(
          result.items.map((exam) => ({
            ...exam,
            course: exam.courseTitle,
            starts: localTime(exam.startsAt),
            ends: localTime(exam.endsAt),
          })),
          ["id", "course", "title", "status", "starts", "ends"],
        ),
      );
      return result;
    },
  },
  {
    path: ["exams", "show"],
    summary: "Settings, network rules and problems of an exam (course staff)",
    usage: "<examId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const exam = await (
        await ctx.client()
      ).exams.get({ examId: arg(positionals, 0, "examId") });
      printExam(ctx, exam);
      return exam;
    },
  },
  {
    path: ["exams", "create"],
    summary: "Create an exam in a course; a draft unless --publish",
    usage: `--course <courseId> --title <title> --starts <time> --ends <time> [--due <time>] [--summary <text>] [--problem <problem>:<points>]... [--languages <lang,...>] [--cooldown <sec>] [--late-penalty none|flat:<pct>|daily:<pct>] ${networkCreateUsage} [--publish]`,
    options: {
      course: { type: "string", description: "Course the exam belongs to" },
      ...settingsOptions,
      ...problemOption,
      ...createNetworkOptions,
      publish: { type: "boolean", description: "Publish it instead of saving a draft" },
    },
    async run(ctx, values) {
      const settings = settingsChange(values);
      const network = networkChange(values);
      const courseId = required(values, "course");
      const title = required(values, "title");
      const startsAt = required(values, "starts", time);
      const endsAt = required(values, "ends", (v, n) => time(v, n, { endOfDay: true }));
      const client = await ctx.client();
      const { body } = await client.exams.create({
        ...settings,
        ...network,
        courseId,
        title,
        startsAt,
        endsAt,
        allowedLanguages: settings.allowedLanguages ?? [],
        problems: (await examProblems(client, values)) ?? [],
        pageLockEnabled: network.pageLockEnabled ?? false,
        ipBindingEnabled: network.ipBindingEnabled ?? false,
        ipWhitelistEnabled: network.ipWhitelistEnabled ?? false,
        ipWhitelist: network.ipWhitelist ?? [],
        examPasswordEnabled: false,
        status: values.publish === true ? "published" : "draft",
      });
      ctx.out(`Created exam ${body.id} (${body.status}).`);
      return body;
    },
  },
  {
    path: ["exams", "update"],
    summary: "Change an exam's title, summary, schedule, languages, cooldown or late penalty",
    usage:
      "<examId> [--title <title>] [--summary <text>] [--starts <time>] [--due <time>] [--ends <time>] [--languages <lang,...>] [--cooldown <sec>] [--late-penalty none|flat:<pct>|daily:<pct>]",
    positionals: 1,
    options: settingsOptions,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "examId");
      const change = nothingToChange(settingsChange(values));
      const exam = await (await ctx.client()).exams.update({ examId: id, ...change });
      printExam(ctx, exam);
      return exam;
    },
  },
  {
    path: ["exams", "delete"],
    summary: "Delete a draft exam (needs --yes)",
    usage: "<examId> --yes",
    positionals: 1,
    options: yes,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "examId");
      const client = await ctx.client();
      const exam = await client.exams.get({ examId: id });
      const preview = confirm(
        ctx,
        values,
        `delete ${exam.status} exam "${exam.title}" (${exam.id})`,
        {
          deleted: false,
          exam: { id: exam.id, title: exam.title, status: exam.status },
        },
      );
      if (preview) return preview;
      await client.exams.delete({ examId: id });
      ctx.out(`Deleted exam ${exam.id}.`);
      return { deleted: true, exam: { id: exam.id, title: exam.title, status: exam.status } };
    },
  },
  {
    path: ["exams", "publish"],
    summary: "Publish a draft exam",
    usage: "<examId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const exam = await (
        await ctx.client()
      ).exams.update({ examId: arg(positionals, 0, "examId"), status: "published" });
      ctx.out(`Published exam ${exam.id} (${exam.status}).`);
      return exam;
    },
  },
  {
    path: ["exams", "problems"],
    summary: "Show the problems and points; --problem replaces them",
    usage: "<examId> [--problem <problem>:<points>]...",
    positionals: 1,
    options: problemOption,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "examId");
      const client = await ctx.client();
      const problems = await examProblems(client, values);
      let exam = await client.exams.get({ examId: id });
      if (problems) {
        exam = await client.exams.update({
          examId: id,
          problems,
          gradingRevision: exam.gradingRevision,
        });
      }
      printProblems(ctx, exam);
      return { problems: exam.problems, totalPoints: exam.totalPoints };
    },
  },
  {
    path: ["exams", "roster"],
    summary: "Students who may take the exam and whether they entered or submitted",
    usage: "<examId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const result = await (
        await ctx.client()
      ).exams.candidates({
        examId: arg(positionals, 0, "examId"),
      });
      ctx.out(
        table(
          result.items.map((c) => ({
            ...c,
            account: c.userId ? "linked" : "pending",
            submitted: localTime(c.submittedAt),
          })),
          ["username", "name", "account", "state", "submitted"],
        ),
      );
      return result;
    },
  },
  {
    path: ["exams", "network"],
    summary: "Show or change page lock, IP allowlist, IP binding and violation mode",
    usage:
      "<examId> [--page-lock on|off] [--ip-binding on|off] [--allow-ip <cidr>]... [--allowlist off] [--violation-mode block|notify]",
    positionals: 1,
    options: networkOptions,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "examId");
      const change = networkChange(values);
      const client = await ctx.client();
      const exam = Object.values(change).some((value) => value !== undefined)
        ? await client.exams.update({ examId: id, ...change })
        : await client.exams.get({ examId: id });
      printNetwork(ctx, exam);
      return {
        pageLockEnabled: exam.pageLockEnabled,
        ipWhitelistEnabled: exam.ipWhitelistEnabled,
        ipWhitelist: exam.ipWhitelist,
        ipBindingEnabled: exam.ipBindingEnabled,
        ipViolationMode: exam.ipViolationMode,
      };
    },
  },
  {
    path: ["exams", "proctor"],
    summary: "Who is in the exam: sessions, leave attempts, bound IPs and violations",
    usage: "<examId> [--state active|submitted|idle]",
    positionals: 1,
    options: {
      state: {
        type: "string",
        description: "Only sessions in this state: active, submitted or idle",
      },
    },
    async run(ctx, values, positionals) {
      const state = oneOf(values, "state", SESSION_STATES);
      const result = await (
        await ctx.client()
      ).exams.candidates({
        examId: arg(positionals, 0, "examId"),
      });
      const items = state ? result.items.filter((c) => c.state === state) : result.items;
      ctx.out(
        table(
          items.map((c) => ({
            ...c,
            started: localTime(c.startedAt),
            leaves: c.leaveAttempts,
            violations: c.ipViolations,
          })),
          ["username", "name", "state", "started", "leaves", "ipPin", "violations"],
        ),
      );
      return { items, nextCursor: result.nextCursor };
    },
  },
  {
    path: ["exams", "violations"],
    summary: "Recent IP rule violations, newest first",
    usage: "<examId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const result = await (
        await ctx.client()
      ).exams.ipViolations({
        examId: arg(positionals, 0, "examId"),
      });
      ctx.out(
        table(
          result.items.map((v) => ({
            ...v,
            time: localTime(v.createdAt),
            type: v.violationType,
          })),
          ["time", "handle", "name", "type", "actualIp", "expectedIp"],
        ),
      );
      return result;
    },
  },
  {
    path: ["exams", "reset-ip"],
    summary: "Clear a student's bound IP and allow ten minutes from any address",
    usage: "<examId> <username>",
    positionals: 2,
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "examId");
      const client = await ctx.client();
      const match = await resolveStudent(client, id, arg(positionals, 1, "username"));
      await client.exams.resetIpBinding({ examId: id, userId: match.userId });
      ctx.out(`Cleared the IP binding of ${match.username}.`);
      return { examId: id, userId: match.userId, username: match.username, reset: true };
    },
  },
  {
    path: ["exams", "release"],
    summary: "End a student's active exam session so they can re-enter (needs --yes)",
    usage: "<examId> <username> --yes",
    positionals: 2,
    options: yes,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "examId");
      const client = await ctx.client();
      const match = await resolveStudent(client, id, arg(positionals, 1, "username"));
      const summary = { examId: id, userId: match.userId, username: match.username };
      const preview = confirm(
        ctx,
        values,
        `end the ${match.state} session of ${match.username}`,
        {
          ...summary,
          released: false,
        },
      );
      if (preview) return preview;
      await client.exams.releaseSession({ examId: id, userId: match.userId });
      ctx.out(`Ended the exam session of ${match.username}.`);
      return { ...summary, released: true };
    },
  },
  {
    path: ["exams", "results"],
    summary: "Per-student scores and class statistics",
    usage: "<examId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const result = await (
        await ctx.client()
      ).exams.results({ examId: arg(positionals, 0, "examId") });
      const letters = result.problems.map((p) => p.letter);
      ctx.out(
        table(
          result.rows.map((row) => ({
            username: row.username,
            name: row.name,
            total: row.total,
            ...Object.fromEntries(
              row.cells.map((cell, i) => [letters[i] ?? cell.problemId, cell.score]),
            ),
          })),
          ["username", "name", ...letters, "total"],
        ),
      );
      const s = result.stats;
      ctx.out(
        `\n${String(s.submitted)}/${String(s.studentCount)} submitted, average ${String(s.average)}, median ${String(s.median)}, max ${String(s.max)} of ${String(s.totalPoints)}`,
      );
      return result;
    },
  },
];
