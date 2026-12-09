import type { NojvClient } from "../sdk/client";
import type { Command, Context, Values } from "../lib/command";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";

type Exam = Awaited<ReturnType<NojvClient["exams"]["get"]>>;
type ExamChange = Omit<Parameters<NojvClient["exams"]["update"]>[0], "examId">;

const STATUSES = ["all", "upcoming", "running", "ended", "draft"] as const;
const VIOLATION_MODES = ["block", "notify"] as const;
const SESSION_STATES = ["active", "submitted", "idle"] as const;

function examId(positionals: string[], extra = ""): string {
  const id = positionals[0];
  if (!id) throw new UsageError(`Missing exam id. Usage: <examId>${extra}`);
  return id;
}

function str(values: Values, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

function list(values: Values, name: string): string[] | undefined {
  const value = values[name];
  return Array.isArray(value) ? value : undefined;
}

function time(values: Values, name: string): string | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime()))
    throw new UsageError(`--${name} is not a valid time: ${raw}`);
  return date.toISOString();
}

function onOff(values: Values, name: string): boolean | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  if (raw === "on") return true;
  if (raw === "off") return false;
  throw new UsageError(`--${name} must be on or off.`);
}

function integer(values: Values, name: string): number | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new UsageError(`--${name} must be a whole number of seconds.`);
  }
  return value;
}

function oneOf<T extends string>(values: Values, name: string, allowed: readonly T[]) {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const match = allowed.find((value) => value === raw);
  if (!match) throw new UsageError(`--${name} must be one of ${allowed.join(", ")}.`);
  return match;
}

function languages(values: Values) {
  return list(values, "language") as ExamChange["allowedLanguages"];
}

function latePenalty(values: Values): ExamChange["adjustmentRules"] {
  const raw = str(values, "late-penalty");
  if (raw === undefined) return undefined;
  if (raw === "none") return [];
  const [kind, pct] = raw.split(":");
  const value = Number(pct);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new UsageError("--late-penalty takes none, flat:<percent> or daily:<percent>.");
  }
  if (kind === "flat") return [{ type: "flat_late_penalty", penaltyPct: value }];
  if (kind === "daily") return [{ type: "daily_late_penalty", perDayPct: value }];
  throw new UsageError("--late-penalty takes none, flat:<percent> or daily:<percent>.");
}

function problemPoints(raw: string[]) {
  return raw.map((entry) => {
    const at = entry.lastIndexOf("=");
    const problemId = entry.slice(0, at).trim();
    const points = Number(entry.slice(at + 1));
    if (at <= 0 || !problemId || !Number.isFinite(points) || points < 0) {
      throw new UsageError(`Expected <problemId>=<points>, got ${entry}.`);
    }
    return { problemId, points };
  });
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

function definedKeys(change: object): string[] {
  return Object.entries(change)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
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

async function resolveStudent(client: NojvClient, id: string, student: string) {
  const { items } = await client.exams.candidates({ examId: id });
  const match = items.find((c) => c.userId === student || c.username === student);
  if (!match?.userId) {
    throw new CliError(`No student ${student} in this exam's course.`, EXIT.error, "not_found");
  }
  return match;
}

const settingsOptions = {
  title: { type: "string" },
  summary: { type: "string" },
  starts: { type: "string" },
  due: { type: "string" },
  ends: { type: "string" },
  language: { type: "string", multiple: true },
  cooldown: { type: "string" },
  "late-penalty": { type: "string" },
} as const;

const networkOptions = {
  "page-lock": { type: "string" },
  "ip-binding": { type: "string" },
  "allow-ip": { type: "string", multiple: true },
  allowlist: { type: "string" },
  "violation-mode": { type: "string" },
} as const;

function settingsChange(values: Values): ExamChange {
  return {
    title: str(values, "title"),
    summary: str(values, "summary"),
    startsAt: time(values, "starts"),
    dueAt: time(values, "due"),
    endsAt: time(values, "ends"),
    allowedLanguages: languages(values),
    submitCooldownSec: integer(values, "cooldown"),
    adjustmentRules: latePenalty(values),
  };
}

export const examCommands: Command[] = [
  {
    path: ["exams", "list"],
    summary: "Exams in your courses with their times and status",
    usage: "[--course <courseId>] [--status all|upcoming|running|ended|draft]",
    options: { course: { type: "string" }, status: { type: "string" } },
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
    async run(ctx, _values, positionals) {
      const exam = await (await ctx.client()).exams.get({ examId: examId(positionals) });
      printExam(ctx, exam);
      return exam;
    },
  },
  {
    path: ["exams", "create"],
    summary: "Create an exam in a course; a draft unless --publish",
    usage:
      "--course <courseId> --title <title> --starts <time> --ends <time> [--due <time>] [--summary <text>] [--problem <problemId>=<points>]... [--language <lang>]... [--cooldown <seconds>] [--late-penalty none|flat:<pct>|daily:<pct>] [--page-lock] [--ip-binding] [--allow-ip <cidr>]... [--violation-mode block|notify] [--exam-passwords] [--publish]",
    options: {
      course: { type: "string" },
      ...settingsOptions,
      problem: { type: "string", multiple: true },
      "page-lock": { type: "boolean" },
      "ip-binding": { type: "boolean" },
      "allow-ip": { type: "string", multiple: true },
      "violation-mode": { type: "string" },
      "exam-passwords": { type: "boolean" },
      publish: { type: "boolean" },
    },
    async run(ctx, values) {
      const courseId = str(values, "course");
      const title = str(values, "title");
      const startsAt = time(values, "starts");
      const endsAt = time(values, "ends");
      if (!courseId || !title || !startsAt || !endsAt) {
        throw new UsageError("--course, --title, --starts and --ends are required.");
      }
      const allow = list(values, "allow-ip");
      const { body } = await (
        await ctx.client()
      ).exams.create({
        courseId,
        title,
        summary: str(values, "summary"),
        startsAt,
        dueAt: time(values, "due"),
        endsAt,
        adjustmentRules: latePenalty(values),
        allowedLanguages: languages(values) ?? [],
        submitCooldownSec: integer(values, "cooldown"),
        problems: problemPoints(list(values, "problem") ?? []),
        pageLockEnabled: values["page-lock"] === true,
        ipBindingEnabled: values["ip-binding"] === true,
        ipWhitelistEnabled: allow !== undefined,
        ipWhitelist: allow ?? [],
        ipViolationMode: oneOf(values, "violation-mode", VIOLATION_MODES),
        examPasswordEnabled: values["exam-passwords"] === true,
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
      "<examId> [--title <title>] [--summary <text>] [--starts <time>] [--due <time>] [--ends <time>] [--language <lang>]... [--cooldown <seconds>] [--late-penalty none|flat:<pct>|daily:<pct>]",
    options: settingsOptions,
    async run(ctx, values, positionals) {
      const id = examId(positionals);
      const change = settingsChange(values);
      if (definedKeys(change).length === 0) throw new UsageError("Nothing to change.");
      const exam = await (await ctx.client()).exams.update({ examId: id, ...change });
      printExam(ctx, exam);
      return exam;
    },
  },
  {
    path: ["exams", "delete"],
    summary: "Delete a draft exam (needs --yes)",
    usage: "<examId> --yes",
    options: { yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = examId(positionals);
      const client = await ctx.client();
      const exam = await client.exams.get({ examId: id });
      if (values.yes !== true) {
        ctx.out(`Would delete ${exam.status} exam "${exam.title}" (${exam.id}). Add --yes.`);
        return {
          deleted: false,
          exam: { id: exam.id, title: exam.title, status: exam.status },
        };
      }
      await client.exams.delete({ examId: id });
      ctx.out(`Deleted exam ${exam.id}.`);
      return { deleted: true, exam: { id: exam.id, title: exam.title, status: exam.status } };
    },
  },
  {
    path: ["exams", "publish"],
    summary: "Publish a draft exam",
    usage: "<examId>",
    async run(ctx, _values, positionals) {
      const exam = await (
        await ctx.client()
      ).exams.update({ examId: examId(positionals), status: "published" });
      ctx.out(`Published exam ${exam.id} (${exam.status}).`);
      return exam;
    },
  },
  {
    path: ["exams", "problems"],
    summary: "Show the problems and points, or replace them with --set",
    usage: "<examId> [--set <problemId>=<points>]...",
    options: { set: { type: "string", multiple: true } },
    async run(ctx, values, positionals) {
      const id = examId(positionals);
      const set = list(values, "set");
      const problems = set ? problemPoints(set) : undefined;
      const client = await ctx.client();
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
    async run(ctx, _values, positionals) {
      const result = await (
        await ctx.client()
      ).exams.candidates({
        examId: examId(positionals),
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
    options: networkOptions,
    async run(ctx, values, positionals) {
      const id = examId(positionals);
      const change = networkChange(values);
      const client = await ctx.client();
      const exam =
        definedKeys(change).length > 0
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
    options: { state: { type: "string" } },
    async run(ctx, values, positionals) {
      const state = oneOf(values, "state", SESSION_STATES);
      const result = await (
        await ctx.client()
      ).exams.candidates({
        examId: examId(positionals),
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
    async run(ctx, _values, positionals) {
      const result = await (
        await ctx.client()
      ).exams.ipViolations({
        examId: examId(positionals),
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
    usage: "<examId> <username|userId>",
    async run(ctx, _values, positionals) {
      const id = examId(positionals, " <username|userId>");
      const student = positionals[1];
      if (!student) throw new UsageError("Missing student. Usage: <examId> <username|userId>");
      const client = await ctx.client();
      const match = await resolveStudent(client, id, student);
      await client.exams.resetIpBinding({ examId: id, userId: match.userId ?? "" });
      ctx.out(`Cleared the IP binding of ${match.username}.`);
      return { examId: id, userId: match.userId, username: match.username, reset: true };
    },
  },
  {
    path: ["exams", "release"],
    summary: "End a student's active exam session so they can re-enter (needs --yes)",
    usage: "<examId> <username|userId> --yes",
    options: { yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = examId(positionals, " <username|userId>");
      const student = positionals[1];
      if (!student) throw new UsageError("Missing student. Usage: <examId> <username|userId>");
      const client = await ctx.client();
      const match = await resolveStudent(client, id, student);
      const summary = { examId: id, userId: match.userId, username: match.username };
      if (values.yes !== true) {
        ctx.out(`Would end the ${match.state} session of ${match.username}. Add --yes.`);
        return { ...summary, released: false };
      }
      await client.exams.releaseSession({ examId: id, userId: match.userId ?? "" });
      ctx.out(`Ended the exam session of ${match.username}.`);
      return { ...summary, released: true };
    },
  },
  {
    path: ["exams", "results"],
    summary: "Per-student scores and class statistics",
    usage: "<examId>",
    async run(ctx, _values, positionals) {
      const result = await (await ctx.client()).exams.results({ examId: examId(positionals) });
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
