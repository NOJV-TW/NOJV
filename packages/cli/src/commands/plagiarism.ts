import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Command, Context, Values } from "../lib/command";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";

type ContextType = "assessment" | "exam" | "contest";

const contextOptions = {
  assignment: { type: "string" },
  exam: { type: "string" },
  contest: { type: "string" },
} as const;

const CONTEXT_USAGE = "(--assignment <id> | --exam <id> | --contest <id>)";

function target(values: Values): { contextType: ContextType; contextId: string } {
  const given = (
    [
      ["assessment", values.assignment],
      ["exam", values.exam],
      ["contest", values.contest],
    ] as const
  ).filter((entry): entry is readonly [ContextType, string] => typeof entry[1] === "string");
  const [only] = given;
  if (!only || given.length > 1) throw new UsageError(`Pass exactly one of ${CONTEXT_USAGE}.`);
  return { contextType: only[0], contextId: only[1] };
}

function pairKeyArg(positionals: string[]): { key: string; parts: [string, string, string] } {
  const parts = positionals.join("|").split("|");
  if (parts.length !== 3 || parts.some((p) => p === "")) {
    throw new UsageError("Pass a pair key 'userA|userB|problem' or <userA> <userB> <problem>.");
  }
  const [a, b, problemId] = parts as [string, string, string];
  return { key: `${a < b ? a : b}|${a < b ? b : a}|${problemId}`, parts: [a, b, problemId] };
}

async function loadReport(ctx: Context, values: Values) {
  const where = target(values);
  const page = await (await ctx.client()).plagiarism.listReports(where);
  return { where, report: page.items[0] ?? null };
}

export const plagiarismCommands: Command[] = [
  {
    path: ["plagiarism", "run"],
    summary: "Run similarity detection over the accepted submissions",
    usage: CONTEXT_USAGE,
    options: contextOptions,
    async run(ctx, values) {
      const { body } = await (await ctx.client()).plagiarism.run(target(values));
      ctx.out("Detection started. Check it with `nojv plagiarism status`.");
      return body;
    },
  },
  {
    path: ["plagiarism", "status"],
    summary: "Show whether the report is pending, running, completed or failed",
    usage: CONTEXT_USAGE,
    options: contextOptions,
    async run(ctx, values) {
      const { where, report } = await loadReport(ctx, values);
      if (!report) {
        ctx.out("No report yet. Start one with `nojv plagiarism run`.");
        return { ...where, report: null };
      }
      const summary = {
        ...where,
        status: report.status,
        triggeredAt: report.triggeredAt,
        completedAt: report.completedAt,
        pairCount: report.pairs.length,
        flaggedCount: report.flags.length,
      };
      ctx.out(
        `${report.status}, started ${localTime(report.triggeredAt)}, finished ${localTime(report.completedAt)}`,
      );
      if (report.status === "completed") {
        ctx.out(`${String(summary.pairCount)} pairs, ${String(summary.flaggedCount)} flagged`);
      }
      return summary;
    },
  },
  {
    path: ["plagiarism", "pairs"],
    summary: "List similar pairs, most similar first (flagged pairs hidden unless --flagged)",
    usage: `${CONTEXT_USAGE} [--min <similarity>] [--flagged]`,
    options: { ...contextOptions, min: { type: "string" }, flagged: { type: "boolean" } },
    async run(ctx, values) {
      const min = values.min === undefined ? 50 : Number(values.min);
      if (!Number.isFinite(min)) throw new UsageError("--min must be a number.");
      const { report } = await loadReport(ctx, values);
      const flags = new Map((report?.flags ?? []).map((f) => [f.pairKey, f]));
      const pairs = (report?.pairs ?? [])
        .filter((p) => p.similarity >= min)
        .map((p) => ({ ...p, flagId: flags.get(p.pairKey)?.id ?? null }))
        .filter((p) => values.flagged === true || p.flagId === null);
      ctx.out(
        table(
          pairs.map((p) => ({
            similarity: p.similarity,
            problem: p.problemId,
            userA: p.userId1,
            userB: p.userId2,
            flag: p.flagId,
            pair: p.pairKey,
          })),
          ["similarity", "problem", "userA", "userB", "flag", "pair"],
        ),
      );
      return { status: report?.status ?? null, pairs };
    },
  },
  {
    path: ["plagiarism", "compare"],
    summary: "Show both sources of a pair, or write them under --out for diff",
    usage: `<pair> ${CONTEXT_USAGE} [--out <dir>]`,
    options: { ...contextOptions, out: { type: "string" } },
    async run(ctx, values, positionals) {
      const where = target(values);
      const { parts } = pairKeyArg(positionals);
      const [a, b, problemId] = parts;
      const client = await ctx.client();
      const sides = await Promise.all(
        [a, b].map(async (userId) => ({
          userId,
          ...(await client.plagiarism.source({ ...where, userId, problemId })),
        })),
      );
      const out = typeof values.out === "string" ? values.out : undefined;
      for (const side of sides) {
        for (const file of side.files) {
          if (out) {
            const dest = path.resolve(out, side.userId, file.path);
            if (!dest.startsWith(path.resolve(out, side.userId) + path.sep)) {
              throw new CliError(`Refusing to write outside ${out}: ${file.path}`, EXIT.error);
            }
            await mkdir(path.dirname(dest), { recursive: true });
            await writeFile(dest, file.content);
          } else {
            ctx.out(`==> ${side.userId}/${file.path} (submission ${side.submissionId}) <==`);
            ctx.out(file.content);
          }
        }
      }
      if (out) {
        ctx.out(`Wrote ${path.join(out, a)} and ${path.join(out, b)}. Compare with diff -r.`);
      }
      return { ...where, problemId, sources: sides };
    },
  },
  {
    path: ["plagiarism", "flag"],
    summary: "Flag a pair as reviewed, with an optional note",
    usage: `<pair> ${CONTEXT_USAGE} [--note <text>]`,
    options: { ...contextOptions, note: { type: "string" } },
    async run(ctx, values, positionals) {
      const [userAId, userBId, problemId] = pairKeyArg(positionals).parts;
      const { body: flag } = await (
        await ctx.client()
      ).plagiarism.flag({
        ...target(values),
        userAId,
        userBId,
        problemId,
        note: typeof values.note === "string" ? values.note : null,
      });
      ctx.out(`Flagged ${flag.pairKey} (flag ${flag.id}).`);
      return flag;
    },
  },
  {
    path: ["plagiarism", "unflag"],
    summary: "Remove a pair flag by flag id, or by pair with its context (needs --yes)",
    usage: `<flag> [--yes] | <pair> ${CONTEXT_USAGE} [--yes]`,
    options: { ...contextOptions, yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      let flagId =
        positionals.length === 1 && !positionals[0]?.includes("|") ? positionals[0] : "";
      if (!flagId) {
        const { key } = pairKeyArg(positionals);
        const { report } = await loadReport(ctx, values);
        flagId = report?.flags.find((f) => f.pairKey === key)?.id ?? "";
        if (!flagId) throw new CliError(`Pair ${key} is not flagged.`, EXIT.error, "not_found");
      }
      if (values.yes !== true) {
        ctx.out(`Would remove flag ${flagId}. Run again with --yes to remove it.`);
        return { removed: false, flag: { id: flagId } };
      }
      await (await ctx.client()).plagiarism.unflag({ id: flagId });
      ctx.out(`Removed flag ${flagId}.`);
      return { removed: true, flag: { id: flagId } };
    },
  },
];
