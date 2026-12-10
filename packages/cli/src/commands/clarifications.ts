import { arg, oneOf, str, time } from "../lib/args";
import type { NojvClient } from "../lib/client";
import { confirm, type Command } from "../lib/command";
import { contextOf, contextOptions, contextUsage } from "../lib/context";
import { UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { resolveProblemRef } from "../lib/problem-ref";

const TEMPLATES = ["noComment", "readProblem", "yes", "no"] as const;

type ClarificationView = Awaited<
  ReturnType<NojvClient["clarifications"]["list"]>
>["items"][number];

const LIST_CONTEXTS = ["contest", "assignment", "exam"] as const;
const ASK_CONTEXTS = ["assignment", "contest"] as const;

function clarificationRows(items: ClarificationView[]) {
  return items.map((c) => ({
    id: c.id,
    state: c.state,
    problem: c.problem?.title ?? "",
    from: c.askedBy?.username ?? (c.isMine ? "you" : ""),
    public: c.isPublic,
    question: c.questionText,
    answer: c.answerText ?? "",
    asked: localTime(c.createdAt),
  }));
}

const clarificationColumns = ["id", "state", "problem", "from", "public", "question", "answer"];

export const clarificationCommands: Command[] = [
  {
    path: ["clarifications", "list"],
    summary: "Questions and answers of a contest, assignment or exam",
    usage: `(${contextUsage(LIST_CONTEXTS)}) [--since <time>]`,
    options: {
      ...contextOptions(LIST_CONTEXTS),
      since: { type: "string", description: "Only questions asked after this time" },
    },
    async run(ctx, values) {
      const { type, id } = contextOf(values, LIST_CONTEXTS);
      const since = time(values, "since");
      const result = await (
        await ctx.client()
      ).clarifications.list({
        [`${type}Id`]: id,
        ...(since ? { since } : {}),
      });
      ctx.out(table(clarificationRows(result.items), clarificationColumns));
      return result;
    },
  },
  {
    path: ["clarifications", "ask"],
    summary: "Ask a question in an assignment, or in a contest after it ends (not exams)",
    usage: `(${contextUsage(ASK_CONTEXTS)}) [--problem <problem>] <question>...`,
    positionals: Infinity,
    options: {
      ...contextOptions(ASK_CONTEXTS),
      problem: {
        type: "string",
        description: "The problem it is about: its letter, problem id or display id",
      },
    },
    async run(ctx, values, positionals) {
      const target = contextOf(values, ASK_CONTEXTS);
      const questionText = positionals.join(" ").trim();
      if (questionText.length < 10) {
        throw new UsageError("The question must be at least 10 characters.");
      }
      const client = await ctx.client();
      const ref = str(values, "problem");
      const problemId = ref
        ? (await resolveProblemRef(client, ref, target)).problemId
        : undefined;
      const context =
        target.type === "contest"
          ? { type: target.type, contestId: target.id }
          : { type: target.type, assignmentId: target.id };
      const { body } = await client.clarifications.create({
        context,
        questionText,
        ...(problemId ? { problemId } : {}),
      });
      ctx.out(`Asked ${body.id}.`);
      return body;
    },
  },
  {
    path: ["clarifications", "answer"],
    summary:
      "Answer a question for everyone (--private for the asker only), or with a public --template",
    usage: `<clarificationId> (<answer>... [--private] | --template ${TEMPLATES.join("|")})`,
    positionals: Infinity,
    options: {
      template: {
        type: "string",
        description: `Standard public reply: ${TEMPLATES.join(", ")}`,
      },
      private: { type: "boolean", description: "Show the answer to the asker only" },
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "clarificationId");
      const text = positionals.slice(1).join(" ").trim();
      const template = oneOf(values, "template", TEMPLATES);
      if (Boolean(text) === Boolean(template)) {
        throw new UsageError("Give either an answer or --template.");
      }
      if (template && values.private === true) {
        throw new UsageError("Standard replies are always public.");
      }
      const row = await (
        await ctx.client()
      ).clarifications.answer({
        id,
        ...(template ? { template } : { answerText: text, isPublic: values.private !== true }),
      });
      ctx.out(`Answered ${row.id}${row.isPublic ? " for everyone" : " privately"}.`);
      return row;
    },
  },
  {
    path: ["clarifications", "dismiss"],
    summary: "Dismiss a question without answering",
    usage: "<clarificationId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const row = await (
        await ctx.client()
      ).clarifications.dismiss({
        id: arg(positionals, 0, "clarificationId"),
        state: "dismissed",
      });
      ctx.out(`Dismissed ${row.id}.`);
      return row;
    },
  },
  {
    path: ["clarifications", "delete"],
    summary: "Delete a question (needs --yes)",
    usage: "<clarificationId> --yes",
    positionals: 1,
    options: {
      yes: { type: "boolean", description: "Do it; without it, only show what would happen" },
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "clarificationId");
      const client = await ctx.client();
      if (values.yes !== true) {
        const row = await client.clarifications.get({ id });
        return confirm(ctx, values, `delete ${row.id}: "${row.questionText}"`, {
          clarificationId: id,
          deleted: false,
        });
      }
      await client.clarifications.delete({ id });
      ctx.out(`Deleted ${id}.`);
      return { clarificationId: id, deleted: true };
    },
  },
];
