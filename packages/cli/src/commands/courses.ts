import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

import type { Command, Context, Values } from "../lib/command";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { findWorkspace, LANGUAGE_FILES, type WorkspaceLanguage } from "../lib/workspace";
import type { NojvClient } from "../sdk/client";

type Client = NojvClient;

function str(values: Values, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

function need(value: string | undefined, what: string): string {
  if (!value) throw new UsageError(`Missing ${what}.`);
  return value;
}

function int(value: string | undefined, what: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n)) throw new UsageError(`${what} must be a whole number.`);
  return n;
}

function time(value: string | undefined, what: string): string | undefined {
  if (value === undefined) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
    throw new UsageError(`${what} is not a valid date: ${value}`);
  return date.toISOString();
}

function languages(value: string | undefined): WorkspaceLanguage[] | undefined {
  return value
    ?.split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      if (!(item in LANGUAGE_FILES)) throw new UsageError(`Unknown language: ${item}.`);
      return item as WorkspaceLanguage;
    });
}

function confirm(ctx: Context, values: Values, description: string): boolean {
  if (values.yes === true) return true;
  ctx.info(`This would ${description}. Pass --yes to do it.`);
  return false;
}

async function text(values: Values, inline: string, file: string): Promise<string | undefined> {
  const path = str(values, file);
  return path === undefined ? str(values, inline) : readFile(path, "utf8");
}

const yes = { yes: { type: "boolean" } } as const;

async function membershipFor(client: Client, courseId: string, username: string) {
  const { items } = await client.courses.members({ courseId });
  const member = items.find((m) => m.username === username);
  if (!member) {
    throw new CliError(`${username} is not a member of this course.`, EXIT.error, "not_found");
  }
  return member;
}

function problemSpecs(values: Values): { problemId: string; points: number }[] | undefined {
  const specs = values.problem;
  if (specs === undefined) return undefined;
  return (Array.isArray(specs) ? specs : [String(specs)]).map((spec) => {
    const [problemId = "", points = ""] = spec.split(":");
    const n = Number(points);
    if (!problemId || !Number.isFinite(n) || n < 0) {
      throw new UsageError(`--problem takes <problemId>:<points>, got ${spec}.`);
    }
    return { problemId, points: n };
  });
}

const scheduleOptions = {
  title: { type: "string" },
  opens: { type: "string" },
  due: { type: "string" },
  closes: { type: "string" },
  languages: { type: "string" },
  "max-attempts": { type: "string" },
  problem: { type: "string", multiple: true },
} as const;

function scheduleInput(values: Values) {
  const maxAttempts = int(str(values, "max-attempts"), "--max-attempts");
  const allowedLanguages = languages(str(values, "languages"));
  return {
    ...(str(values, "title") === undefined ? {} : { title: str(values, "title") }),
    ...(values.opens === undefined ? {} : { opensAt: time(str(values, "opens"), "--opens") }),
    ...(values.due === undefined ? {} : { dueAt: time(str(values, "due"), "--due") }),
    ...(values.closes === undefined
      ? {}
      : { closesAt: time(str(values, "closes"), "--closes") }),
    ...(allowedLanguages === undefined ? {} : { allowedLanguages }),
    ...(maxAttempts === undefined ? {} : { maxAttemptsPerDay: maxAttempts }),
  };
}

type Assignment = Awaited<ReturnType<Client["assignments"]["get"]>>;

function printAssignment(ctx: Context, a: Assignment): Assignment {
  ctx.out(`${a.id}  ${a.title} [${a.status}]`);
  ctx.out(
    `opens ${localTime(a.opensAt)}, due ${localTime(a.dueAt)}, closes ${localTime(a.closesAt)}`,
  );
  ctx.out(table(a.problems, ["letter", "problemId", "title", "points"]));
  return a;
}

async function updateAssignment(
  ctx: Context,
  assignmentId: string,
  patch: Omit<Parameters<Client["assignments"]["update"]>[0], "assignmentId">,
) {
  const client = await ctx.client();
  return printAssignment(ctx, await client.assignments.update({ assignmentId, ...patch }));
}

async function gradingContext(ctx: Context, values: Values) {
  const assignmentId = str(values, "assignment");
  const examId = str(values, "exam");
  if (!assignmentId === !examId)
    throw new UsageError("Pass exactly one of --assignment or --exam.");
  const client = await ctx.client();
  if (assignmentId) {
    const assignment = await client.assignments.get({ assignmentId });
    return {
      client,
      courseId: assignment.courseId,
      query: { assignmentId },
      context: { type: "assignment" as const, assignmentId },
      problemId: (ref: string) =>
        assignment.problems.find((p) => p.letter === ref.toUpperCase())?.problemId ?? ref,
    };
  }
  return {
    client,
    courseId: need(str(values, "course"), "--course (the exam's course)"),
    query: { examId: examId ?? "" },
    context: { type: "exam" as const, examId: examId ?? "" },
    problemId: (ref: string) => ref,
  };
}

const gradingOptions = {
  assignment: { type: "string" },
  exam: { type: "string" },
  course: { type: "string" },
} as const;
const gradingUsage = "(--assignment <id> | --exam <id> --course <id>)";

async function gradingTarget(ctx: Context, values: Values, positionals: string[]) {
  const [username, problemRef] = positionals;
  if (!username || !problemRef) throw new UsageError("Pass <username> <problem>.");
  const target = await gradingContext(ctx, values);
  const member = await membershipFor(target.client, target.courseId, username);
  return { ...target, member, problemId: target.problemId(problemRef) };
}

const courseCommands: Command[] = [
  {
    path: ["courses", "create"],
    summary: "Create a course",
    usage: "--title <title> --description <text> [--year <ROC year> --semester <1-3>]",
    options: {
      title: { type: "string" },
      description: { type: "string" },
      year: { type: "string" },
      semester: { type: "string" },
    },
    async run(ctx, values) {
      const client = await ctx.client();
      const { body } = await client.courses.create({
        title: need(str(values, "title"), "--title"),
        description: need(str(values, "description"), "--description"),
        academicYear: int(str(values, "year"), "--year"),
        semester: int(str(values, "semester"), "--semester"),
      });
      ctx.out(`Created course ${body.id}: ${body.title}`);
      return body;
    },
  },
  {
    path: ["courses", "copy"],
    summary: "Copy a course into a new term, shifting its schedule to a new start date",
    usage: "<courseId> --title <title> --year <ROC year> --semester <1-3> --start <YYYY-MM-DD>",
    options: {
      title: { type: "string" },
      year: { type: "string" },
      semester: { type: "string" },
      start: { type: "string" },
    },
    async run(ctx, values, [courseId]) {
      const client = await ctx.client();
      const source = need(courseId, "<courseId>");
      const preview = await client.courses.rollover({ courseId: source });
      const { body } = await client.courses.copy({
        courseId: source,
        newTitle: str(values, "title") ?? preview.title,
        academicYear: int(need(str(values, "year"), "--year"), "--year") ?? 0,
        semester: int(need(str(values, "semester"), "--semester"), "--semester") ?? 0,
        sourceStart: preview.sourceStart,
        targetStart: need(str(values, "start"), "--start"),
        scheduleRevision: preview.scheduleRevision,
      });
      ctx.out(
        `Created course ${body.id}: ${body.title} with ${String(preview.activities.length)} activities`,
      );
      return body;
    },
  },
  {
    path: ["courses", "update"],
    summary: "Change a course's title, description or term",
    usage:
      "<courseId> [--title <title>] [--description <text>] [--year <ROC year> --semester <1-3>]",
    options: {
      title: { type: "string" },
      description: { type: "string" },
      year: { type: "string" },
      semester: { type: "string" },
    },
    async run(ctx, values, [courseId]) {
      const client = await ctx.client();
      const course = await client.courses.update({
        courseId: need(courseId, "<courseId>"),
        title: str(values, "title"),
        description: str(values, "description"),
        academicYear: int(str(values, "year"), "--year"),
        semester: int(str(values, "semester"), "--semester"),
      });
      ctx.out(`Updated course ${course.id}: ${course.title}`);
      return course;
    },
  },
  {
    path: ["courses", "archive"],
    summary: "Archive a course (read-only), or restore it with --undo",
    usage: "<courseId> [--undo]",
    options: { undo: { type: "boolean" } },
    async run(ctx, values, [courseId]) {
      const client = await ctx.client();
      const course = await client.courses.update({
        courseId: need(courseId, "<courseId>"),
        archived: values.undo !== true,
      });
      ctx.out(`${course.title} is ${course.archived ? "archived" : "active"}.`);
      return course;
    },
  },
  {
    path: ["courses", "delete"],
    summary: "Delete a course that has no submissions",
    usage: "<courseId> --yes",
    options: yes,
    async run(ctx, values, [courseId]) {
      const client = await ctx.client();
      const course = await client.courses.get({ courseId: need(courseId, "<courseId>") });
      if (
        !confirm(
          ctx,
          values,
          `delete course ${course.id} (${course.title}) and its ${String(course.studentCount)} memberships`,
        )
      ) {
        return { deleted: false, course };
      }
      await client.courses.delete({ courseId: course.id });
      ctx.out(`Deleted course ${course.title}.`);
      return { deleted: true, course };
    },
  },
  {
    path: ["courses", "members"],
    summary: "List course members",
    usage: "<courseId>",
    async run(ctx, _values, [courseId]) {
      const client = await ctx.client();
      const members = await client.courses.members({ courseId: need(courseId, "<courseId>") });
      ctx.out(
        table(
          members.items.map((m) => ({ ...m, pending: m.isPending })),
          ["username", "name", "role", "pending", "email"],
        ),
      );
      return members;
    },
  },
  {
    path: ["courses", "members", "add"],
    summary: "Add members by username; unknown usernames wait until they sign up",
    usage: "<courseId> <username...> [--ta]",
    options: { ta: { type: "boolean" } },
    async run(ctx, values, [courseId, ...usernames]) {
      if (usernames.length === 0) throw new UsageError("Pass at least one username.");
      const client = await ctx.client();
      const result = await client.courses.addMembers({
        courseId: need(courseId, "<courseId>"),
        usernames,
        role: values.ta === true ? "ta" : "student",
      });
      ctx.out(
        `Added ${String(result.added)} (${String(result.pendingCreated)} pending, ${String(result.reactivated)} reactivated, ${String(result.skipped)} skipped).`,
      );
      return result;
    },
  },
  {
    path: ["courses", "members", "role"],
    summary: "Change a member's role",
    usage: "<courseId> <username> <student|ta>",
    async run(ctx, _values, [courseId, username, role]) {
      if (role !== "student" && role !== "ta")
        throw new UsageError("The role must be student or ta.");
      const client = await ctx.client();
      const course = need(courseId, "<courseId>");
      const member = await membershipFor(client, course, need(username, "<username>"));
      const updated = await client.courses.updateMember({
        courseId: course,
        membershipId: member.membershipId,
        role,
      });
      ctx.out(`${username ?? ""} is now ${updated.role}.`);
      return updated;
    },
  },
  {
    path: ["courses", "members", "remove"],
    summary: "Remove a member from a course",
    usage: "<courseId> <username> --yes",
    options: yes,
    async run(ctx, values, [courseId, username]) {
      const client = await ctx.client();
      const course = need(courseId, "<courseId>");
      const member = await membershipFor(client, course, need(username, "<username>"));
      if (
        !confirm(
          ctx,
          values,
          `remove ${member.username ?? member.name} (${member.role}) from the course`,
        )
      ) {
        return { removed: false, member };
      }
      await client.courses.removeMember({
        courseId: course,
        membershipId: member.membershipId,
      });
      ctx.out(`Removed ${member.username ?? member.name}.`);
      return { removed: true, member };
    },
  },
  {
    path: ["courses", "announcements"],
    summary: "List course announcements",
    usage: "<courseId>",
    async run(ctx, _values, [courseId]) {
      const client = await ctx.client();
      const result = await client.courses.announcements({
        courseId: need(courseId, "<courseId>"),
      });
      ctx.out(
        table(
          result.items.map((a) => ({ ...a, createdAt: localTime(a.createdAt) })),
          ["id", "title", "pinned", "createdAt", "authorName"],
        ),
      );
      return result;
    },
  },
  {
    path: ["courses", "announce"],
    summary: "Post a course announcement",
    usage:
      "<courseId> --title <title> (--body <text> | --body-file <file>) [--pin] [--expires <time>]",
    options: {
      title: { type: "string" },
      body: { type: "string" },
      "body-file": { type: "string" },
      pin: { type: "boolean" },
      expires: { type: "string" },
    },
    async run(ctx, values, [courseId]) {
      const client = await ctx.client();
      const { body } = await client.courses.createAnnouncement({
        courseId: need(courseId, "<courseId>"),
        title: need(str(values, "title"), "--title"),
        content: need(await text(values, "body", "body-file"), "--body or --body-file"),
        pinned: values.pin === true,
        expiresAt: time(str(values, "expires"), "--expires") ?? null,
      });
      ctx.out(`Posted announcement ${body.id}.`);
      return body;
    },
  },
  {
    path: ["courses", "announcements", "edit"],
    summary: "Edit, pin or unpin an announcement",
    usage:
      "<courseId> <announcementId> [--title <title>] [--body <text> | --body-file <file>] [--pin | --unpin]",
    options: {
      title: { type: "string" },
      body: { type: "string" },
      "body-file": { type: "string" },
      pin: { type: "boolean" },
      unpin: { type: "boolean" },
    },
    async run(ctx, values, [courseId, announcementId]) {
      const client = await ctx.client();
      const pinned = values.pin === true ? true : values.unpin === true ? false : undefined;
      const updated = await client.courses.updateAnnouncement({
        courseId: need(courseId, "<courseId>"),
        announcementId: need(announcementId, "<announcementId>"),
        title: str(values, "title"),
        content: await text(values, "body", "body-file"),
        pinned,
      });
      ctx.out(`Updated announcement ${updated.id}.`);
      return updated;
    },
  },
  {
    path: ["courses", "announcements", "delete"],
    summary: "Delete an announcement",
    usage: "<courseId> <announcementId> --yes",
    options: yes,
    async run(ctx, values, [courseId, announcementId]) {
      const client = await ctx.client();
      const course = need(courseId, "<courseId>");
      const id = need(announcementId, "<announcementId>");
      const { items } = await client.courses.announcements({ courseId: course });
      const announcement = items.find((a) => a.id === id);
      if (
        !confirm(
          ctx,
          values,
          `delete announcement ${id}${announcement ? ` (${announcement.title})` : ""}`,
        )
      ) {
        return { deleted: false, announcement };
      }
      await client.courses.deleteAnnouncement({ courseId: course, announcementId: id });
      ctx.out(`Deleted announcement ${id}.`);
      return { deleted: true, announcement };
    },
  },
  {
    path: ["courses", "analytics"],
    summary:
      "Course statistics for staff: assignment averages, hardest problems, students at risk",
    usage: "<courseId>",
    async run(ctx, _values, [courseId]) {
      const client = await ctx.client();
      const stats = await client.courses.analytics({ courseId: need(courseId, "<courseId>") });
      ctx.out(
        `${String(stats.studentCount)} students, ${String(stats.assessmentCount)} assignments`,
      );
      ctx.out(table(stats.assessmentSummaries, ["title", "avgScore", "completionRate"]));
      ctx.out(
        `\nHardest problems:\n${table(stats.hardestProblems, ["title", "attempters", "solvers", "acRate"])}`,
      );
      ctx.out(
        `\nStudents at risk:\n${table(stats.studentsAtRisk, ["username", "name", "reason"])}`,
      );
      return stats;
    },
  },
  {
    path: ["courses", "problems"],
    summary: "List the course problem library",
    usage: "<courseId>",
    async run(ctx, _values, [courseId]) {
      const client = await ctx.client();
      const result = await client.courses.problems({ courseId: need(courseId, "<courseId>") });
      ctx.out(table(result.items, ["id", "displayId", "title", "status", "visibility"]));
      return result;
    },
  },
  {
    path: ["courses", "problems", "add"],
    summary: "Add problems to the course library",
    usage: "<courseId> <problemId...>",
    async run(ctx, _values, [courseId, ...problemIds]) {
      if (problemIds.length === 0) throw new UsageError("Pass at least one problem id.");
      const client = await ctx.client();
      const result = await client.courses.addProblems({
        courseId: need(courseId, "<courseId>"),
        problemIds,
      });
      ctx.out(`Library now includes ${result.problemIds.join(", ")}.`);
      return result;
    },
  },
  {
    path: ["courses", "problems", "remove"],
    summary: "Remove a problem from the course library",
    usage: "<courseId> <problemId> --yes",
    options: yes,
    async run(ctx, values, [courseId, problemId]) {
      const client = await ctx.client();
      const course = need(courseId, "<courseId>");
      const id = need(problemId, "<problemId>");
      if (!confirm(ctx, values, `remove problem ${id} from the course library`)) {
        return { removed: false, problemId: id };
      }
      await client.courses.removeProblem({ courseId: course, problemId: id });
      ctx.out(`Removed ${id} from the library.`);
      return { removed: true, problemId: id };
    },
  },
];

const assignmentCommands: Command[] = [
  {
    path: ["assignments", "create"],
    summary: "Create an assignment (a draft unless --publish)",
    usage:
      "--course <id> --title <title> --opens <time> --due <time> [--closes <time>] [--languages c,cpp,...] [--max-attempts <n>] [--problem <id>:<points>]... [--publish]",
    options: { ...scheduleOptions, course: { type: "string" }, publish: { type: "boolean" } },
    async run(ctx, values) {
      const client = await ctx.client();
      const input = scheduleInput(values);
      const { body } = await client.assignments.create({
        ...input,
        courseId: need(str(values, "course"), "--course"),
        title: need(input.title, "--title"),
        opensAt: need(input.opensAt, "--opens"),
        dueAt: need(input.dueAt, "--due"),
        problems: problemSpecs(values) ?? [],
        status: values.publish === true ? "published" : "draft",
      });
      return printAssignment(ctx, body);
    },
  },
  {
    path: ["assignments", "update"],
    summary: "Change an assignment's title, schedule, languages or attempt limit",
    usage:
      "<assignmentId> [--title <title>] [--opens <time>] [--due <time>] [--closes <time>] [--languages c,cpp,...] [--max-attempts <n>]",
    options: { ...scheduleOptions },
    async run(ctx, values, [assignmentId]) {
      if (values.problem !== undefined)
        throw new UsageError("Use `nojv assignments problems` to change problems.");
      return updateAssignment(ctx, need(assignmentId, "<assignmentId>"), scheduleInput(values));
    },
  },
  {
    path: ["assignments", "problems"],
    summary: "Replace an assignment's problems and points",
    usage: "<assignmentId> --problem <id>:<points> [--problem <id>:<points>]...",
    options: { problem: { type: "string", multiple: true } },
    async run(ctx, values, [assignmentId]) {
      const id = need(assignmentId, "<assignmentId>");
      const problems = problemSpecs(values);
      if (!problems) throw new UsageError("Pass at least one --problem <id>:<points>.");
      const client = await ctx.client();
      const current = await client.assignments.get({ assignmentId: id });
      return updateAssignment(ctx, id, { problems, gradingRevision: current.gradingRevision });
    },
  },
  {
    path: ["assignments", "extend"],
    summary: "Move the deadline later, including after the assignment has closed",
    usage: "<assignmentId> --due <time> [--closes <time>]",
    options: { due: { type: "string" }, closes: { type: "string" } },
    async run(ctx, values, [assignmentId]) {
      const dueAt = need(time(str(values, "due"), "--due"), "--due");
      return updateAssignment(ctx, need(assignmentId, "<assignmentId>"), {
        dueAt,
        closesAt: time(str(values, "closes"), "--closes") ?? dueAt,
      });
    },
  },
  {
    path: ["assignments", "publish"],
    summary: "Publish a draft assignment",
    usage: "<assignmentId>",
    async run(ctx, _values, [assignmentId]) {
      return updateAssignment(ctx, need(assignmentId, "<assignmentId>"), {
        status: "published",
      });
    },
  },
  {
    path: ["assignments", "unpublish"],
    summary: "Return a published assignment that has no submissions to draft",
    usage: "<assignmentId>",
    async run(ctx, _values, [assignmentId]) {
      return updateAssignment(ctx, need(assignmentId, "<assignmentId>"), { status: "draft" });
    },
  },
  {
    path: ["assignments", "delete"],
    summary: "Delete a draft assignment",
    usage: "<assignmentId> --yes",
    options: yes,
    async run(ctx, values, [assignmentId]) {
      const client = await ctx.client();
      const assignment = await client.assignments.get({
        assignmentId: need(assignmentId, "<assignmentId>"),
      });
      if (
        !confirm(ctx, values, `delete draft assignment ${assignment.id} (${assignment.title})`)
      ) {
        return { deleted: false, assignment };
      }
      await client.assignments.delete({ assignmentId: assignment.id });
      ctx.out(`Deleted ${assignment.title}.`);
      return { deleted: true, assignment };
    },
  },
  {
    path: ["assignments", "matrix"],
    summary: "Live per-student, per-problem results",
    usage: "<assignmentId>",
    async run(ctx, _values, [assignmentId]) {
      const client = await ctx.client();
      const matrix = await client.assignments.matrix({
        assignmentId: need(assignmentId, "<assignmentId>"),
      });
      ctx.out(
        table(
          matrix.rows.map((row) => ({
            handle: row.handle,
            name: row.displayName,
            total: row.total,
            ...Object.fromEntries(
              row.cells.map((cell, i) => [
                matrix.problems[i]?.letter ?? cell.problemId,
                cell.score,
              ]),
            ),
          })),
          ["handle", "name", ...matrix.problems.map((p) => p.letter), "total"],
        ),
      );
      return matrix;
    },
  },
];

const gradingCommands: Command[] = [
  {
    path: ["grades"],
    summary: "Course gradebook (your own row as a student); --csv writes the spreadsheet",
    usage: "[--course <id>] [--csv <file>]",
    options: { course: { type: "string" }, csv: { type: "string" } },
    async run(ctx, values) {
      let courseId = str(values, "course");
      if (!courseId) {
        const { workspace } = await findWorkspace(ctx.cwd);
        if (workspace.context.type !== "assignment") {
          throw new UsageError("Pass --course <id>; this workspace is not in a course.");
        }
        courseId = workspace.context.courseId;
      }
      const client = await ctx.client();
      const csvPath = str(values, "csv");
      if (csvPath) {
        const file = await client.courses.gradesCsv({ courseId });
        await writeFile(csvPath, await file.text());
        ctx.out(`Wrote ${csvPath}.`);
        return { courseId, csv: csvPath };
      }
      const gradebook = await client.courses.grades({ courseId });
      ctx.out(
        table(gradebook.rows, ["username", "name", "total"]) +
          `\n\nMaximum ${String(gradebook.maxTotal)}`,
      );
      return gradebook;
    },
  },
  {
    path: ["overrides"],
    summary: "List score overrides in an assignment or exam",
    usage: gradingUsage,
    options: gradingOptions,
    async run(ctx, values) {
      const { client, query } = await gradingContext(ctx, values);
      const result = await client.overrides.list(query);
      ctx.out(table(result.items, ["username", "problemTitle", "overrideScore", "reason"]));
      return result;
    },
  },
  {
    path: ["overrides", "set"],
    summary: "Set a student's score on one problem (problem id, or letter in an assignment)",
    usage: `<username> <problem> --score <n> --reason <text> ${gradingUsage}`,
    options: { ...gradingOptions, score: { type: "string" }, reason: { type: "string" } },
    async run(ctx, values, positionals) {
      const { client, query, context, member, problemId } = await gradingTarget(
        ctx,
        values,
        positionals,
      );
      const overrideScore = int(need(str(values, "score"), "--score"), "--score") ?? 0;
      const reason = need(str(values, "reason"), "--reason");
      const existing = (await client.overrides.list(query)).items.find(
        (o) => o.courseMembershipId === member.membershipId && o.problemId === problemId,
      );
      const override = existing
        ? await client.overrides.update({ id: existing.id, overrideScore, reason })
        : (
            await client.overrides.create({
              context,
              courseMembershipId: member.membershipId,
              problemId,
              overrideScore,
              reason,
            })
          ).body;
      ctx.out(
        `Score for ${member.username ?? member.name} on ${problemId} is now ${String(overrideScore)}.`,
      );
      return override;
    },
  },
  {
    path: ["overrides", "clear"],
    summary: "Remove a score override so the judged score applies again",
    usage: `<username> <problem> ${gradingUsage} --yes`,
    options: { ...gradingOptions, ...yes },
    async run(ctx, values, positionals) {
      const { client, query, member, problemId } = await gradingTarget(
        ctx,
        values,
        positionals,
      );
      const existing = (await client.overrides.list(query)).items.find(
        (o) => o.courseMembershipId === member.membershipId && o.problemId === problemId,
      );
      if (!existing) throw new CliError("No override to clear.", EXIT.error, "not_found");
      if (
        !confirm(
          ctx,
          values,
          `remove the override of ${String(existing.overrideScore)} for ${member.username ?? member.name} on ${problemId}`,
        )
      ) {
        return { cleared: false, override: existing };
      }
      await client.overrides.delete({ id: existing.id });
      ctx.out("Override removed.");
      return { cleared: true, override: existing };
    },
  },
  {
    path: ["feedback"],
    summary: "List written feedback in an assignment or exam",
    usage: gradingUsage,
    options: gradingOptions,
    async run(ctx, values) {
      const { client, query } = await gradingContext(ctx, values);
      const result = await client.feedback.list(query);
      ctx.out(table(result.items, ["username", "problemTitle", "comment"]));
      return result;
    },
  },
  {
    path: ["feedback", "set"],
    summary: "Write or replace feedback for a student on one problem",
    usage: `<username> <problem> (--comment <text> | --comment-file <file>) ${gradingUsage}`,
    options: {
      ...gradingOptions,
      comment: { type: "string" },
      "comment-file": { type: "string" },
    },
    async run(ctx, values, positionals) {
      const { client, context, member, problemId } = await gradingTarget(
        ctx,
        values,
        positionals,
      );
      const saved = await client.feedback.put({
        context,
        courseMembershipId: member.membershipId,
        problemId,
        comment: need(
          await text(values, "comment", "comment-file"),
          "--comment or --comment-file",
        ),
      });
      ctx.out(`Saved feedback for ${member.username ?? member.name}.`);
      return saved;
    },
  },
  {
    path: ["feedback", "clear"],
    summary: "Delete feedback for a student on one problem",
    usage: `<username> <problem> ${gradingUsage} --yes`,
    options: { ...gradingOptions, ...yes },
    async run(ctx, values, positionals) {
      const { client, query, member, problemId } = await gradingTarget(
        ctx,
        values,
        positionals,
      );
      const existing = (await client.feedback.list(query)).items.find(
        (f) => f.courseMembershipId === member.membershipId && f.problemId === problemId,
      );
      if (!existing) throw new CliError("No feedback to clear.", EXIT.error, "not_found");
      if (
        !confirm(
          ctx,
          values,
          `delete the feedback for ${member.username ?? member.name} on ${problemId}`,
        )
      ) {
        return { cleared: false, feedback: existing };
      }
      await client.feedback.delete({ id: existing.id });
      ctx.out("Feedback deleted.");
      return { cleared: true, feedback: existing };
    },
  },
];

const terminal = new Set(["completed", "failed", "cancelled"]);

async function watch(ctx: Context, client: Client, workflowId: string) {
  for (;;) {
    const progress = await client.rejudges.get({ workflowId });
    ctx.info(`${progress.status}: ${String(progress.completed)}/${String(progress.total)}`);
    if (terminal.has(progress.status)) {
      if (progress.status === "failed") {
        throw new CliError(`Rejudge ${workflowId} failed.`, EXIT.error, "rejudge_failed");
      }
      return { workflowId, ...progress };
    }
    await sleep(2000);
  }
}

const rejudgeCommands: Command[] = [
  {
    path: ["rejudges", "start"],
    summary: "Rejudge one submission, or every submission to a problem in a context",
    usage:
      "(<submissionId> | --problem <id> [--assignment <id> | --contest <id> | --exam <id>] [--user <id>]... [--since <time>] [--until <time>]) [--watch]",
    options: {
      problem: { type: "string" },
      assignment: { type: "string" },
      contest: { type: "string" },
      exam: { type: "string" },
      user: { type: "string", multiple: true },
      since: { type: "string" },
      until: { type: "string" },
      watch: { type: "boolean" },
    },
    async run(ctx, values, [submissionId]) {
      const problemId = str(values, "problem");
      if (!submissionId === !problemId) {
        throw new UsageError("Pass a submission id, or --problem for a batch rejudge.");
      }
      const users = values.user;
      const client = await ctx.client();
      const { body } = await client.rejudges.start(
        submissionId
          ? { submissionId }
          : {
              problemId: problemId ?? "",
              assignmentId: str(values, "assignment"),
              contestId: str(values, "contest"),
              examId: str(values, "exam"),
              userIds: Array.isArray(users) ? users : undefined,
              since: time(str(values, "since"), "--since"),
              until: time(str(values, "until"), "--until"),
            },
      );
      ctx.out(`Rejudge ${body.workflowId} queued.`);
      return values.watch === true ? watch(ctx, client, body.workflowId) : body;
    },
  },
  {
    path: ["rejudges", "watch"],
    summary: "Follow a rejudge until it finishes",
    usage: "<workflowId>",
    async run(ctx, _values, [workflowId]) {
      const client = await ctx.client();
      const result = await watch(ctx, client, need(workflowId, "<workflowId>"));
      ctx.out(`Rejudge ${result.status}.`);
      return result;
    },
  },
  {
    path: ["rejudges", "cancel"],
    summary: "Cancel a running rejudge",
    usage: "<workflowId>",
    async run(ctx, _values, [workflowId]) {
      const client = await ctx.client();
      const { body } = await client.rejudges.cancel({
        workflowId: need(workflowId, "<workflowId>"),
      });
      ctx.out(
        body.status === "requested"
          ? "Cancellation requested."
          : `Rejudge already ${body.status}.`,
      );
      return { workflowId, ...body };
    },
  },
];

export const courseStaffCommands: Command[] = [
  ...courseCommands,
  ...assignmentCommands,
  ...gradingCommands,
  ...rejudgeCommands,
];
