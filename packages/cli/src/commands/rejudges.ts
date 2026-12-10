import { setTimeout as sleep } from "node:timers/promises";

import { arg, list, required, str, time } from "../lib/args";
import type { NojvClient } from "../lib/client";
import type { Command, Context, Values } from "../lib/command";
import { contextOptions, contextUsage, optionalContextOf } from "../lib/context";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { table } from "../lib/format";
import { membershipFor } from "../lib/members";
import { contextProblems, resolveProblemRef, type ProblemContext } from "../lib/problem-ref";

const CONTEXTS = ["assignment", "contest", "exam"] as const;
const contextFlags = `[${contextUsage(CONTEXTS)}]`;

const terminal = new Set(["completed", "failed", "cancelled"]);

const problemOption = {
  problem: {
    type: "string",
    description:
      "The problem: its id or <assignmentId>/<letter>; with a context flag also its letter or display id",
  },
} as const;

async function rejudgeScope(client: NojvClient, values: Values, ref: string) {
  const { problemId, context } = await resolveProblemRef(
    client,
    ref,
    optionalContextOf(values, CONTEXTS),
  );
  return {
    context,
    problemId,
    scope: {
      assignmentId: context?.type === "assignment" ? context.id : undefined,
      contestId: context?.type === "contest" ? context.id : undefined,
      examId: context?.type === "exam" ? context.id : undefined,
    },
  };
}

async function userIds(
  client: NojvClient,
  context: ProblemContext | undefined,
  usernames: string[],
): Promise<string[]> {
  if (!context) throw new UsageError(`--user needs one of ${contextUsage(CONTEXTS)}.`);
  if (context.type !== "contest") {
    const { courseId } = await contextProblems(client, { type: context.type, id: context.id });
    return Promise.all(
      usernames.map(async (username) => {
        const { userId } = await membershipFor(client, courseId, username);
        if (!userId) {
          throw new CliError(`${username} has not signed up yet.`, EXIT.error, "not_found");
        }
        return userId;
      }),
    );
  }
  const { entries } = await client.contests.scoreboard({ id: context.id });
  return usernames.map((username) => {
    const userId = entries.find((u) => u.username === username)?.userId;
    if (!userId) {
      throw new CliError(
        `${username} is not a participant of this contest.`,
        EXIT.error,
        "not_found",
      );
    }
    return userId;
  });
}

async function watch(ctx: Context, client: NojvClient, workflowId: string) {
  let last = "";
  for (;;) {
    const progress = await client.rejudges.get({ workflowId });
    const line = `${progress.status}: ${String(progress.completed)}/${String(progress.total)}`;
    if (line !== last) ctx.info(line);
    last = line;
    if (terminal.has(progress.status)) {
      if (progress.status === "failed") {
        throw new CliError(`Rejudge ${workflowId} failed.`, EXIT.error, "rejudge_failed");
      }
      ctx.out(`Rejudge ${progress.status}.`);
      return { workflowId, ...progress };
    }
    await sleep(2000);
  }
}

export const rejudgeCommands: Command[] = [
  {
    path: ["rejudges", "start"],
    summary: "Rejudge one submission, or every submission to a problem in a context",
    usage: `(<submissionId> | --problem <problem> ${contextFlags} [--user <username>]... [--since <time>] [--until <time>]) [--watch]`,
    positionals: 1,
    options: {
      ...problemOption,
      ...contextOptions(CONTEXTS),
      user: {
        type: "string",
        multiple: true,
        description: "Only this student's submissions (username); needs a context",
      },
      since: {
        type: "string",
        description: "Only submissions from this time: YYYY-MM-DD[ HH:MM] local, or ISO 8601",
      },
      until: {
        type: "string",
        description: "Only submissions up to this time: YYYY-MM-DD[ HH:MM] local, or ISO 8601",
      },
      watch: { type: "boolean", description: "Follow progress until the rejudge finishes" },
    },
    async run(ctx, values, positionals) {
      const problemRef = str(values, "problem");
      if (!positionals[0] === !problemRef) {
        throw new UsageError("Pass a submission id, or --problem for a batch rejudge.");
      }
      const client = await ctx.client();
      const usernames = list(values, "user");
      const target = problemRef ? await rejudgeScope(client, values, problemRef) : undefined;
      const input = target
        ? {
            problemId: target.problemId,
            ...target.scope,
            userIds: usernames && (await userIds(client, target.context, usernames)),
            since: time(values, "since"),
            until: time(values, "until"),
          }
        : { submissionId: arg(positionals, 0, "submissionId") };
      const { body } = await client.rejudges.start(input);
      ctx.out(`Rejudge ${body.workflowId} queued.`);
      return values.watch === true ? watch(ctx, client, body.workflowId) : body;
    },
  },
  {
    path: ["rejudges", "list"],
    summary: "Your running or queued batch rejudges of a problem in one context",
    usage: `--problem <problem> ${contextFlags}`,
    options: { ...problemOption, ...contextOptions(CONTEXTS) },
    async run(ctx, values) {
      const client = await ctx.client();
      const target = await rejudgeScope(client, values, required(values, "problem"));
      const result = await client.rejudges.list({
        problemId: target.problemId,
        ...target.scope,
      });
      ctx.out(table(result.items, ["workflowId", "status", "completed", "total"]));
      return result;
    },
  },
  {
    path: ["rejudges", "watch"],
    summary: "Follow a rejudge until it finishes",
    usage: "<workflowId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const client = await ctx.client();
      return watch(ctx, client, arg(positionals, 0, "workflowId"));
    },
  },
  {
    path: ["rejudges", "cancel"],
    summary: "Cancel a running rejudge",
    usage: "<workflowId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const workflowId = arg(positionals, 0, "workflowId");
      const client = await ctx.client();
      const { body } = await client.rejudges.cancel({ workflowId });
      ctx.out(
        body.status === "requested"
          ? "Cancellation requested."
          : `Rejudge already ${body.status}.`,
      );
      return { workflowId, ...body };
    },
  },
];
