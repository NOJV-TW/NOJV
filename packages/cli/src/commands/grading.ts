import { int, required, str, textFrom } from "../lib/args";
import type { NojvClient } from "../lib/client";
import { confirm, type Command, type Context, type Values } from "../lib/command";
import { contextOf, contextOptions, contextUsage } from "../lib/context";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { table } from "../lib/format";
import { membershipFor } from "../lib/members";
import { contextProblems, findProblem } from "../lib/problem-ref";
import { writeOut } from "../lib/files";
import { findWorkspace } from "../lib/workspace";

const yes = {
  yes: { type: "boolean", description: "Do it; without --yes only show what would happen" },
} as const;

const CONTEXTS = ["assignment", "exam"] as const;

async function gradingContext(ctx: Context, values: Values) {
  const { type, id } = contextOf(values, CONTEXTS);
  const client = await ctx.client();
  const { courseId, problems } = await contextProblems(client, { type, id });
  return {
    client,
    type,
    id,
    courseId,
    problemId: (ref: string) => findProblem(problems, ref, { type, id }),
    query: type === "assignment" ? { assignmentId: id } : { examId: id },
    context:
      type === "assignment"
        ? { type: "assignment" as const, assignmentId: id }
        : { type: "exam" as const, examId: id },
  };
}

const gradingOptions = contextOptions(CONTEXTS);
const gradingUsage = `(${contextUsage(CONTEXTS)})`;
const targetUsage = "<username> <problem>";

async function gradingTarget(ctx: Context, values: Values, positionals: string[]) {
  const [username, problemRef] = positionals;
  if (!username || !problemRef) throw new UsageError(`Pass ${targetUsage}.`);
  const target = await gradingContext(ctx, values);
  const member = await membershipFor(target.client, target.courseId, username);
  const problemId = target.problemId(problemRef);
  return {
    ...target,
    member,
    problemId,
    problemRef,
    who: member.username ?? member.name,
    isTarget: (row: { courseMembershipId: string; problemId: string }) =>
      row.courseMembershipId === member.membershipId && row.problemId === problemId,
  };
}

async function scoresIn(
  client: NojvClient,
  courseId: string,
  type: (typeof CONTEXTS)[number],
  id: string,
) {
  const gradebook = await client.courses.grades({ courseId });
  const column = gradebook.columns.find((c) => c.contextType === type && c.contextId === id);
  return (membershipId: string, problemId: string) => {
    const problem = column?.problems.find((p) => p.problemId === problemId);
    const row = gradebook.rows.find((r) => r.membershipId === membershipId);
    return {
      rawMax: problem?.rawMaxScore ?? null,
      points: row?.cells[`${type}:${id}:${problemId}`] ?? null,
      maxPoints: problem?.maxScore ?? null,
    };
  };
}

export const gradingCommands: Command[] = [
  {
    path: ["grades"],
    summary: "Course gradebook (your own row as a student); --out writes it as CSV",
    usage: "[--course <courseId>] [--out <file>]",
    options: {
      course: {
        type: "string",
        description: "The course id (default: the course of the current workspace)",
      },
      out: { type: "string", description: "Write the full gradebook as CSV to this file" },
    },
    async run(ctx, values) {
      let courseId = str(values, "course");
      if (!courseId) {
        const { workspace } = await findWorkspace(ctx.cwd).catch((error: unknown) => {
          if (error instanceof CliError && error.code === "no_workspace") {
            throw new UsageError(
              "Pass --course <courseId>, or run inside a course problem workspace.",
            );
          }
          throw error;
        });
        if (workspace.context.type !== "assignment") {
          throw new UsageError("Pass --course <courseId>; this workspace is not in a course.");
        }
        courseId = workspace.context.courseId;
      }
      const client = await ctx.client();
      const out = str(values, "out");
      if (out) {
        const file = await client.courses.gradesCsv({ courseId });
        const target = await writeOut(ctx, out, await file.text());
        ctx.out(`Wrote ${target}.`);
        return { courseId, out: target };
      }
      const gradebook = await client.courses.grades({ courseId });
      const columns = gradebook.columns.map((c) => ({
        ...c,
        key: `${c.contextType}:${c.contextId}`,
      }));
      ctx.out(
        table(
          gradebook.rows.map((row) => ({
            ...Object.fromEntries(
              columns.map((c) => {
                const scores = c.problems
                  .map((p) => row.cells[`${c.key}:${p.problemId}`])
                  .filter((score) => typeof score === "number");
                return [
                  c.key,
                  scores.length === 0 ? null : scores.reduce((sum, s) => sum + s, 0),
                ];
              }),
            ),
            username: row.username,
            name: row.name,
            total: row.total,
          })),
          ["username", "name", ...columns.map((c) => c.key), "total"],
          Object.fromEntries(columns.map((c) => [c.key, c.contextTitle])),
        ) + `\n\nMaximum ${String(gradebook.maxTotal)}`,
      );
      return gradebook;
    },
  },
  {
    path: ["overrides", "list"],
    summary: "List score overrides in an assignment or exam, with the points they give",
    usage: gradingUsage,
    options: gradingOptions,
    async run(ctx, values) {
      const { client, courseId, type, id, query } = await gradingContext(ctx, values);
      const result = await client.overrides.list(query);
      const scoreOf = await scoresIn(client, courseId, type, id);
      const items = result.items.map((o) => ({
        ...o,
        ...scoreOf(o.courseMembershipId, o.problemId),
      }));
      ctx.out(
        table(
          items.map((o) => ({
            ...o,
            raw: `${String(o.overrideScore)}/${o.rawMax === null ? "-" : String(o.rawMax)}`,
            points: `${o.points === null ? "-" : String(o.points)}/${o.maxPoints === null ? "-" : String(o.maxPoints)}`,
          })),
          ["username", "problemTitle", "raw", "points", "reason"],
        ),
      );
      return { ...result, items };
    },
  },
  {
    path: ["overrides", "set"],
    summary:
      "Set a student's score on one problem, on the problem's raw scale (problem letter, id or display id)",
    usage: `${targetUsage} --score <score> --reason <text> ${gradingUsage}`,
    positionals: 2,
    options: {
      ...gradingOptions,
      score: {
        type: "string",
        description: "Raw score from 0 to the problem's raw maximum, not assignment points",
      },
      reason: { type: "string", description: "Why the score is overridden" },
    },
    async run(ctx, values, positionals) {
      const overrideScore = required(values, "score", (v, n) => int(v, n, { min: 0 }));
      const reason = required(values, "reason");
      const {
        client,
        courseId,
        type,
        id,
        query,
        context,
        member,
        problemId,
        problemRef,
        who,
        isTarget,
      } = await gradingTarget(ctx, values, positionals);
      const existing = (await client.overrides.list(query)).items.find(isTarget);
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
      const score = (await scoresIn(client, courseId, type, id))(
        member.membershipId,
        problemId,
      );
      const detail =
        score.rawMax === null
          ? " raw"
          : `/${String(score.rawMax)} raw = ${score.points === null ? "-" : String(score.points)}/${String(score.maxPoints)} points`;
      ctx.out(`Score for ${who} on ${problemRef} is now ${String(overrideScore)}${detail}.`);
      return { ...override, ...score };
    },
  },
  {
    path: ["overrides", "clear"],
    summary: "Remove a score override so the judged score applies again",
    usage: `${targetUsage} ${gradingUsage} --yes`,
    positionals: 2,
    options: { ...gradingOptions, ...yes },
    async run(ctx, values, positionals) {
      const { client, query, problemRef, who, isTarget } = await gradingTarget(
        ctx,
        values,
        positionals,
      );
      const existing = (await client.overrides.list(query)).items.find(isTarget);
      if (!existing) throw new CliError("No override to clear.", EXIT.error, "not_found");
      const preview = confirm(
        ctx,
        values,
        `remove the override of ${String(existing.overrideScore)} for ${who} on ${problemRef}`,
        { cleared: false, override: existing },
      );
      if (preview) return preview;
      await client.overrides.delete({ id: existing.id });
      ctx.out("Override removed.");
      return { cleared: true, override: existing };
    },
  },
  {
    path: ["feedback", "list"],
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
    usage: `${targetUsage} (--comment <text> | --comment-file <file>) ${gradingUsage}`,
    positionals: 2,
    options: {
      ...gradingOptions,
      comment: { type: "string", description: "The feedback text" },
      "comment-file": {
        type: "string",
        description: "Read the feedback from this file, or - for stdin",
      },
    },
    async run(ctx, values, positionals) {
      const { client, context, member, problemId, who } = await gradingTarget(
        ctx,
        values,
        positionals,
      );
      const comment = await textFrom(ctx, values, { text: "comment", file: "comment-file" });
      if (!comment) throw new UsageError("Missing --comment or --comment-file.");
      const saved = await client.feedback.put({
        context,
        courseMembershipId: member.membershipId,
        problemId,
        comment,
      });
      ctx.out(`Saved feedback for ${who}.`);
      return saved;
    },
  },
  {
    path: ["feedback", "clear"],
    summary: "Delete feedback for a student on one problem",
    usage: `${targetUsage} ${gradingUsage} --yes`,
    positionals: 2,
    options: { ...gradingOptions, ...yes },
    async run(ctx, values, positionals) {
      const { client, query, problemRef, who, isTarget } = await gradingTarget(
        ctx,
        values,
        positionals,
      );
      const existing = (await client.feedback.list(query)).items.find(isTarget);
      if (!existing) throw new CliError("No feedback to clear.", EXIT.error, "not_found");
      const preview = confirm(ctx, values, `delete the feedback for ${who} on ${problemRef}`, {
        cleared: false,
        feedback: existing,
      });
      if (preview) return preview;
      await client.feedback.delete({ id: existing.id });
      ctx.out("Feedback deleted.");
      return { cleared: true, feedback: existing };
    },
  },
];
