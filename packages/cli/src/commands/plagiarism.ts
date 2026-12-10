import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { num, str } from "../lib/args";
import { confirm, type Command, type Context, type Values } from "../lib/command";
import { contextOf, contextOptions, contextUsage } from "../lib/context";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { resolveProblemRef } from "../lib/problem-ref";
import { safeJoin } from "../lib/workspace";

const CONTEXTS = ["assignment", "exam", "contest"] as const;

const CONTEXT_USAGE = `(${contextUsage(CONTEXTS)})`;

const options = contextOptions(CONTEXTS);

function target(values: Values) {
  const { type, id } = contextOf(values, CONTEXTS);
  return { contextType: type === "assignment" ? "assessment" : type, contextId: id } as const;
}

async function pairArg(
  ctx: Context,
  values: Values,
  positionals: string[],
): Promise<[string, string, string]> {
  const [a, b, ref, ...rest] = positionals.join("|").split("|");
  if (!a || !b || !ref || rest.length > 0) {
    throw new UsageError(
      "Pass a pair key 'userAId|userBId|problemId' or <userAId> <userBId> <problem>.",
    );
  }
  const { problemId } = await resolveProblemRef(
    await ctx.client(),
    ref,
    contextOf(values, CONTEXTS),
  );
  return [a, b, problemId];
}

async function loadReport(ctx: Context, values: Values) {
  const where = target(values);
  const page = await (await ctx.client()).plagiarism.listReports(where);
  return { where, report: page.items[0] ?? null };
}

async function pairFlagId(
  ctx: Context,
  values: Values,
  positionals: string[],
): Promise<string> {
  const [a, b, problemId] = await pairArg(ctx, values, positionals);
  const key = `${a < b ? a : b}|${a < b ? b : a}|${problemId}`;
  const { report } = await loadReport(ctx, values);
  const flag = report?.flags.find((f) => f.pairKey === key);
  if (!flag) throw new CliError(`Pair ${key} is not flagged.`, EXIT.error, "not_found");
  return flag.id;
}

export const plagiarismCommands: Command[] = [
  {
    path: ["plagiarism", "run"],
    summary: "Run similarity detection over the accepted submissions",
    usage: CONTEXT_USAGE,
    options,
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
    options,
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
    usage: `${CONTEXT_USAGE} [--min <0-100>] [--flagged]`,
    options: {
      ...options,
      min: { type: "string", description: "Lowest similarity to show, 0 to 100 (default 50)" },
      flagged: { type: "boolean", description: "Also show pairs that are already flagged" },
    },
    async run(ctx, values) {
      const min = num(values, "min", { min: 0, max: 100 }) ?? 50;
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
      return { items: pairs, status: report?.status ?? null };
    },
  },
  {
    path: ["plagiarism", "compare"],
    summary: "Show both sources of a pair, or write them under --out for diff",
    usage: `<userAId> <userBId> <problem> ${CONTEXT_USAGE} [--out <dir>]`,
    positionals: 3,
    options: {
      ...options,
      out: { type: "string", description: "Write both sources under this directory" },
    },
    async run(ctx, values, positionals) {
      const where = target(values);
      const [a, b, problemId] = await pairArg(ctx, values, positionals);
      const client = await ctx.client();
      const sides = await Promise.all(
        [a, b].map(async (userId) => ({
          userId,
          ...(await client.plagiarism.source({ ...where, userId, problemId })),
        })),
      );
      const out = str(values, "out");
      for (const side of sides) {
        for (const file of side.files) {
          if (out) {
            const dest = safeJoin(path.resolve(ctx.cwd, out, side.userId), file.path);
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
    usage: `<userAId> <userBId> <problem> ${CONTEXT_USAGE} [--note <text>]`,
    positionals: 3,
    options: { ...options, note: { type: "string", description: "A note about the review" } },
    async run(ctx, values, positionals) {
      const [userAId, userBId, problemId] = await pairArg(ctx, values, positionals);
      const { body: flag } = await (
        await ctx.client()
      ).plagiarism.flag({
        ...target(values),
        userAId,
        userBId,
        problemId,
        note: str(values, "note") ?? null,
      });
      ctx.out(`Flagged ${flag.pairKey} (flag ${flag.id}).`);
      return flag;
    },
  },
  {
    path: ["plagiarism", "unflag"],
    summary: "Remove a pair flag by flag id, or by pair with its context (needs --yes)",
    usage: `<flagId> --yes | <userAId> <userBId> <problem> ${CONTEXT_USAGE} --yes`,
    positionals: 3,
    options: { ...options, yes: { type: "boolean", description: "Remove the flag" } },
    async run(ctx, values, positionals) {
      const [first] = positionals;
      const flagId =
        positionals.length === 1 && first && !first.includes("|")
          ? first
          : await pairFlagId(ctx, values, positionals);
      const preview = confirm(ctx, values, `remove flag ${flagId}`, {
        removed: false,
        flag: { id: flagId },
      });
      if (preview) return preview;
      await (await ctx.client()).plagiarism.unflag({ id: flagId });
      ctx.out(`Removed flag ${flagId}.`);
      return { removed: true, flag: { id: flagId } };
    },
  },
];
