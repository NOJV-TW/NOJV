import { readFile } from "node:fs/promises";

import type { Command, Context, Values } from "../lib/command";
import { UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { findWorkspace } from "../lib/workspace";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function contentFrom(values: Values, required: boolean): Promise<string | undefined> {
  const inline = typeof values.content === "string" ? values.content : undefined;
  const file = typeof values.file === "string" ? values.file : undefined;
  if (inline !== undefined && file !== undefined) {
    throw new UsageError("Pass either --content or --file, not both.");
  }
  if (file !== undefined) return file === "-" ? readStdin() : readFile(file, "utf8");
  if (inline === undefined && required) {
    throw new UsageError("Pass the text with --content <text> or --file <path> (- for stdin).");
  }
  return inline;
}

async function problemArg(ctx: Context, positionals: string[]): Promise<string> {
  return positionals[0] ?? (await findWorkspace(ctx.cwd)).workspace.problemId;
}

function one(positionals: string[], what: string): string {
  const [id] = positionals;
  if (!id || positionals.length > 1) throw new UsageError(`Pass exactly one ${what}.`);
  return id;
}

function postType(values: Values): "editorial" | "discussion" {
  const type = values.type ?? "discussion";
  if (type !== "editorial" && type !== "discussion") {
    throw new UsageError("--type must be editorial or discussion.");
  }
  return type;
}

function reason(values: Values): string {
  if (typeof values.reason !== "string" || values.reason.trim() === "") {
    throw new UsageError("Say why with --reason <text>.");
  }
  return values.reason;
}

const VOTES = { up: 1, down: -1, clear: 0 } as const;

const contentOptions = {
  content: { type: "string" },
  file: { type: "string" },
} as const;

export const postCommands: Command[] = [
  {
    path: ["posts", "list"],
    summary: "List a problem's discussions or editorials (problem defaults to the workspace)",
    usage: "[problem] [--type discussion|editorial] [--sort new|top] [--limit n] [--cursor c]",
    options: {
      type: { type: "string" },
      sort: { type: "string" },
      limit: { type: "string" },
      cursor: { type: "string" },
    },
    async run(ctx, values, positionals) {
      const sort = values.sort ?? "new";
      if (sort !== "new" && sort !== "top") throw new UsageError("--sort must be new or top.");
      const page = await (
        await ctx.client()
      ).posts.listForProblem({
        problemId: await problemArg(ctx, positionals),
        type: postType(values),
        sort,
        ...(typeof values.limit === "string" ? { limit: Number(values.limit) } : {}),
        ...(typeof values.cursor === "string" ? { cursor: values.cursor } : {}),
      });
      ctx.out(
        table(
          page.items.map((p) => ({
            id: p.id,
            votes: p.voteScore,
            comments: p.commentCount,
            author: p.author.username ?? p.author.name,
            title: p.title,
            posted: localTime(p.createdAt),
          })),
          ["id", "votes", "comments", "author", "title", "posted"],
        ),
      );
      if (page.nextCursor) ctx.out(`\nMore: --cursor ${page.nextCursor}`);
      return page;
    },
  },
  {
    path: ["posts", "show"],
    summary: "Read a post with its comments",
    usage: "<post>",
    async run(ctx, _values, positionals) {
      const id = one(positionals, "post id");
      const client = await ctx.client();
      const [post, comments] = await Promise.all([
        client.posts.get({ id }),
        client.posts.listComments({ id }),
      ]);
      ctx.out(`${post.title}  (${post.type}, ${String(post.voteScore)} votes)`);
      ctx.out(`by ${post.author.username ?? post.author.name}, ${localTime(post.createdAt)}\n`);
      ctx.out(post.content);
      if (comments.items.length > 0) ctx.out("\nComments:");
      for (const c of comments.items) {
        const indent = c.parentId ? "    " : "  ";
        const who = c.author.username ?? c.author.name;
        const text = c.deleted ? "(deleted)" : c.content;
        ctx.out(`${indent}[${c.id}] ${who}, ${localTime(c.createdAt)}: ${text}`);
      }
      return { post, comments: comments.items };
    },
  },
  {
    path: ["posts", "create"],
    summary: "Start a discussion or write an editorial (problem defaults to the workspace)",
    usage: "[problem] --title <title> (--content <text> | --file <path|->) [--type ...]",
    options: { title: { type: "string" }, type: { type: "string" }, ...contentOptions },
    async run(ctx, values, positionals) {
      if (typeof values.title !== "string") throw new UsageError("Pass --title <title>.");
      const { body: post } = await (
        await ctx.client()
      ).posts.createForProblem({
        problemId: await problemArg(ctx, positionals),
        type: postType(values),
        title: values.title,
        content: (await contentFrom(values, true)) ?? "",
      });
      ctx.out(`Posted ${post.id}.`);
      return post;
    },
  },
  {
    path: ["posts", "edit"],
    summary: "Edit the title or text of your post",
    usage: "<post> [--title <title>] [--content <text> | --file <path|->]",
    options: { title: { type: "string" }, ...contentOptions },
    async run(ctx, values, positionals) {
      const id = one(positionals, "post id");
      const content = await contentFrom(values, false);
      const title = typeof values.title === "string" ? values.title : undefined;
      if (title === undefined && content === undefined) {
        throw new UsageError("Pass --title, --content or --file.");
      }
      const post = await (
        await ctx.client()
      ).posts.update({
        id,
        ...(title !== undefined ? { title } : {}),
        ...(content !== undefined ? { content } : {}),
      });
      ctx.out(`Updated ${post.id}.`);
      return post;
    },
  },
  {
    path: ["posts", "delete"],
    summary: "Delete your post (needs --yes)",
    usage: "<post> [--yes]",
    options: { yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "post id");
      const client = await ctx.client();
      if (values.yes !== true) {
        const post = await client.posts.get({ id });
        ctx.out(`Would delete post ${id}: "${post.title}". Run again with --yes to delete it.`);
        return { deleted: false, post: { id, title: post.title } };
      }
      await client.posts.delete({ id });
      ctx.out(`Deleted post ${id}.`);
      return { deleted: true, post: { id } };
    },
  },
  {
    path: ["posts", "vote"],
    summary: "Upvote, downvote or clear your vote on a post",
    usage: "<post> up|down|clear",
    async run(ctx, _values, positionals) {
      const [id, direction] = positionals;
      if (!id || !direction || !(direction in VOTES) || positionals.length !== 2) {
        throw new UsageError("Usage: nojv posts vote <post> up|down|clear");
      }
      const result = await (
        await ctx.client()
      ).posts.vote({ id, value: VOTES[direction as keyof typeof VOTES] });
      ctx.out(`Score ${String(result.voteScore)}, your vote ${String(result.viewerVote)}.`);
      return result;
    },
  },
  {
    path: ["posts", "report"],
    summary: "Report a post to the moderators",
    usage: "<post> --reason <text>",
    options: { reason: { type: "string" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "post id");
      const report = await (await ctx.client()).posts.report({ id, reason: reason(values) });
      ctx.out(`Reported post ${id}.`);
      return report;
    },
  },
  {
    path: ["comments", "add"],
    summary: "Comment on a post, or reply to a comment with --reply-to",
    usage: "<post> (--content <text> | --file <path|->) [--reply-to <comment>]",
    options: { "reply-to": { type: "string" }, ...contentOptions },
    async run(ctx, values, positionals) {
      const id = one(positionals, "post id");
      const { body: comment } = await (
        await ctx.client()
      ).posts.addComment({
        id,
        content: (await contentFrom(values, true)) ?? "",
        ...(typeof values["reply-to"] === "string" ? { parentId: values["reply-to"] } : {}),
      });
      ctx.out(`Commented ${comment.id}.`);
      return comment;
    },
  },
  {
    path: ["comments", "delete"],
    summary: "Delete your comment (needs --yes)",
    usage: "<comment> [--yes]",
    options: { yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "comment id");
      if (values.yes !== true) {
        ctx.out(`Would delete comment ${id}. Run again with --yes to delete it.`);
        return { deleted: false, comment: { id } };
      }
      await (await ctx.client()).posts.deleteComment({ id });
      ctx.out(`Deleted comment ${id}.`);
      return { deleted: true, comment: { id } };
    },
  },
  {
    path: ["comments", "report"],
    summary: "Report a comment to the moderators",
    usage: "<comment> --reason <text>",
    options: { reason: { type: "string" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "comment id");
      const report = await (
        await ctx.client()
      ).posts.reportComment({ id, reason: reason(values) });
      ctx.out(`Reported comment ${id}.`);
      return report;
    },
  },
];
