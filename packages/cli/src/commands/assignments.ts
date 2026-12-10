import {
  arg,
  attemptReset,
  int,
  languages,
  latePenalty,
  nothingToChange,
  problemSpecs,
  required,
  str,
  time,
} from "../lib/args";
import type { NojvClient } from "../lib/client";
import { confirm, type Command, type Context, type Values } from "../lib/command";
import { UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { resolveProblemRef } from "../lib/problem-ref";

const DEFAULT_POINTS = 100;
const TIME_FORMAT = "YYYY-MM-DD[ HH:MM] in local time, or ISO 8601 with an offset";

const yes = {
  yes: { type: "boolean", description: "Do it; without --yes only show what would happen" },
} as const;

const problemOption = {
  problem: {
    type: "string",
    multiple: true,
    description: `A problem with its points (default ${String(DEFAULT_POINTS)}), in assignment order`,
  },
} as const;

async function assignmentProblems(client: NojvClient, values: Values) {
  const specs = problemSpecs(values);
  if (!specs) return undefined;
  return Promise.all(
    specs.map(async ({ ref, points }) => ({
      problemId: (await resolveProblemRef(client, ref)).problemId,
      points: points ?? DEFAULT_POINTS,
    })),
  );
}

const scheduleOptions = {
  title: { type: "string", description: "Assignment title" },
  opens: { type: "string", description: `When it opens: ${TIME_FORMAT}` },
  due: {
    type: "string",
    description: `Deadline: ${TIME_FORMAT}; a date alone means 23:59`,
  },
  closes: {
    type: "string",
    description: "Last moment late submissions are accepted (default: the deadline)",
  },
  languages: {
    type: "string",
    description: "Allowed languages, comma-separated; publishing needs at least one",
  },
  "max-attempts": { type: "string", description: "Submissions per student per day, 1-999" },
  "attempt-reset": {
    type: "string",
    description: "Local time of day (HH:MM) when the daily attempt count resets",
  },
  "late-penalty": {
    type: "string",
    description: "Penalty after the deadline: none, flat:<percent> or daily:<percent>",
  },
} as const;

const scheduleUsage =
  "[--closes <time>] [--languages <lang,...>] [--max-attempts <n>] [--attempt-reset <HH:MM>] [--late-penalty none|flat:<pct>|daily:<pct>]";

function scheduleInput(values: Values) {
  return {
    title: str(values, "title"),
    opensAt: time(values, "opens"),
    dueAt: time(values, "due", { endOfDay: true }),
    closesAt: time(values, "closes", { endOfDay: true }),
    allowedLanguages: languages(values),
    maxAttemptsPerDay: int(values, "max-attempts", { min: 1, max: 999 }),
    attemptResetMinuteOfDay: attemptReset(values),
    latePenalty: latePenalty(values),
  };
}

type Assignment = Awaited<ReturnType<NojvClient["assignments"]["get"]>>;

function problemRows(a: Assignment) {
  return a.problems.map((p) => ({ ...p, open: `${a.id}/${p.letter}` }));
}

const problemColumns = ["letter", "open", "problemId", "title", "points"];

function printAssignment(ctx: Context, a: Assignment): Assignment {
  ctx.out(`${a.id}  ${a.title} [${a.status}]`);
  ctx.out(
    `opens ${localTime(a.opensAt)}, due ${localTime(a.dueAt)}, closes ${localTime(a.closesAt)}`,
  );
  ctx.out(table(problemRows(a), problemColumns));
  return a;
}

async function updateAssignment(
  ctx: Context,
  assignmentId: string,
  patch: Omit<Parameters<NojvClient["assignments"]["update"]>[0], "assignmentId">,
) {
  const client = await ctx.client();
  return printAssignment(ctx, await client.assignments.update({ assignmentId, ...patch }));
}

export const assignmentCommands: Command[] = [
  {
    path: ["assignments", "create"],
    summary: "Create an assignment (a draft unless --publish)",
    usage: `--course <courseId> --title <title> --opens <time> --due <time> ${scheduleUsage} [--problem <problem>[:<points>]]... [--publish]`,
    options: {
      ...scheduleOptions,
      ...problemOption,
      course: { type: "string", description: "The course id" },
      publish: { type: "boolean", description: "Publish now; needs --languages" },
    },
    async run(ctx, values) {
      const input = scheduleInput(values);
      const publish = values.publish === true;
      if (publish && !input.allowedLanguages?.length) {
        throw new UsageError(
          "Pass --languages c,cpp,... to publish, or create a draft and later run `nojv assignments update <assignmentId> --languages ...` and `nojv assignments publish <assignmentId>`.",
        );
      }
      const client = await ctx.client();
      const { body } = await client.assignments.create({
        ...input,
        courseId: required(values, "course"),
        title: required(values, "title"),
        opensAt: required(values, "opens", time),
        dueAt: required(values, "due", (v, n) => time(v, n, { endOfDay: true })),
        problems: (await assignmentProblems(client, values)) ?? [],
        status: publish ? "published" : "draft",
      });
      return printAssignment(ctx, body);
    },
  },
  {
    path: ["assignments", "update"],
    summary: "Change an assignment's title, summary, schedule, languages or attempt rules",
    usage: `<assignmentId> [--title <title>] [--summary <text>] [--opens <time>] [--due <time>] ${scheduleUsage}`,
    positionals: 1,
    options: {
      ...scheduleOptions,
      summary: { type: "string", description: "Short description shown to students" },
    },
    async run(ctx, values, positionals) {
      return updateAssignment(
        ctx,
        arg(positionals, 0, "assignmentId"),
        nothingToChange({ ...scheduleInput(values), summary: str(values, "summary") }),
      );
    },
  },
  {
    path: ["assignments", "problems"],
    summary: "Show an assignment's problems and points, or replace them with --problem",
    usage: "<assignmentId> [--problem <problem>[:<points>]]...",
    positionals: 1,
    options: problemOption,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "assignmentId");
      const client = await ctx.client();
      const current = await client.assignments.get({ assignmentId: id });
      const problems = await assignmentProblems(client, values);
      if (!problems) {
        const items = problemRows(current);
        ctx.out(table(items, problemColumns));
        return { assignmentId: id, items };
      }
      return updateAssignment(ctx, id, { problems, gradingRevision: current.gradingRevision });
    },
  },
  {
    path: ["assignments", "extend"],
    summary: "Move the deadline later, including after the assignment has closed",
    usage: "<assignmentId> --due <time> [--closes <time>]",
    positionals: 1,
    options: { due: scheduleOptions.due, closes: scheduleOptions.closes },
    async run(ctx, values, positionals) {
      const dueAt = required(values, "due", (v, n) => time(v, n, { endOfDay: true }));
      return updateAssignment(ctx, arg(positionals, 0, "assignmentId"), {
        dueAt,
        closesAt: time(values, "closes", { endOfDay: true }) ?? dueAt,
      });
    },
  },
  {
    path: ["assignments", "publish"],
    summary: "Publish a draft assignment (it needs allowed languages)",
    usage: "<assignmentId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const assignmentId = arg(positionals, 0, "assignmentId");
      const client = await ctx.client();
      const current = await client.assignments.get({ assignmentId });
      if (current.allowedLanguages.length === 0) {
        throw new UsageError(
          `Set the allowed languages first: nojv assignments update ${assignmentId} --languages c,cpp,...`,
        );
      }
      return updateAssignment(ctx, assignmentId, { status: "published" });
    },
  },
  {
    path: ["assignments", "unpublish"],
    summary: "Return a published assignment that has no submissions to draft",
    usage: "<assignmentId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      return updateAssignment(ctx, arg(positionals, 0, "assignmentId"), { status: "draft" });
    },
  },
  {
    path: ["assignments", "delete"],
    summary: "Delete a draft assignment",
    usage: "<assignmentId> --yes",
    positionals: 1,
    options: yes,
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const assignment = await client.assignments.get({
        assignmentId: arg(positionals, 0, "assignmentId"),
      });
      const preview = confirm(
        ctx,
        values,
        `delete draft assignment ${assignment.id} (${assignment.title})`,
        { deleted: false, assignment },
      );
      if (preview) return preview;
      await client.assignments.delete({ assignmentId: assignment.id });
      ctx.out(`Deleted ${assignment.title}.`);
      return { deleted: true, assignment };
    },
  },
  {
    path: ["assignments", "matrix"],
    summary: "Live per-student, per-problem results",
    usage: "<assignmentId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const client = await ctx.client();
      const matrix = await client.assignments.matrix({
        assignmentId: arg(positionals, 0, "assignmentId"),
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
