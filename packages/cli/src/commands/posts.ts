import { postListSortSchema, problemPostTypeSchema } from "@nojv/core";

import { arg, int, nothingToChange, oneOf, required, str, textFrom } from "../lib/args";
import { confirm, type Command, type Context, type Values } from "../lib/command";
import { UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { problemArg } from "../lib/problem-ref";
import { findWorkspace } from "../lib/workspace";

const CONTENT_HINT = "Pass the text with --content <text> or --file <path> (- for stdin).";

async function requiredContent(ctx: Context, values: Values): Promise<string> {
  const content = await textFrom(ctx, values, { text: "content", file: "file" });
  if (content === undefined) throw new UsageError(CONTENT_HINT);
  return content;
}

async function postProblem(ctx: Context, positionals: string[]): Promise<string> {
  const [ref] = positionals;
  return ref ? problemArg(ctx, ref) : (await findWorkspace(ctx.cwd)).workspace.problemId;
}

function postType(values: Values) {
  return oneOf(values, "type", problemPostTypeSchema.options) ?? "discussion";
}

function reason(values: Values): string {
  const text = str(values, "reason")?.trim();
  if (!text) throw new UsageError("Say why with --reason <text>.");
  return text;
}

const VOTES: Record<string, 1 | -1 | 0> = { up: 1, down: -1, clear: 0 };

const contentOptions = {
  content: { type: "string", description: "The text, inline" },
  file: { type: "string", description: "Read the text from a file, or - for stdin" },
} as const;

const typeOption = {
  type: "string",
  description: "discussion (default) or editorial",
} as const;

const reasonOption = {
  reason: { type: "string", description: "Why you are reporting it" },
} as const;

const yesOption = { yes: { type: "boolean", description: "Delete it" } } as const;

export const postCommands: Command[] = [
  {
    path: ["posts", "list"],
    summary: "List a problem's discussions or editorials (problem defaults to the workspace)",
    usage:
      "[<problem>] [--type discussion|editorial] [--sort new|top] [--limit <n>] [--cursor <cursor>]",
    positionals: 1,
    options: {
      type: typeOption,
      sort: { type: "string", description: "new (default) or top" },
      limit: { type: "string", description: "Posts per page, 1 to 100" },
      cursor: { type: "string", description: "Continue from the cursor of the previous page" },
    },
    async run(ctx, values, positionals) {
      const page = await (
        await ctx.client()
      ).posts.listForProblem({
        problemId: await postProblem(ctx, positionals),
        type: postType(values),
        sort: oneOf(values, "sort", postListSortSchema.options) ?? "new",
        limit: int(values, "limit", { min: 1, max: 100 }),
        cursor: str(values, "cursor"),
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
    usage: "<postId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "postId");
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
    usage:
      "[<problem>] --title <title> (--content <text> | --file <path|->) [--type discussion|editorial]",
    positionals: 1,
    options: {
      title: { type: "string", description: "The post title" },
      type: typeOption,
      ...contentOptions,
    },
    async run(ctx, values, positionals) {
      const { body: post } = await (
        await ctx.client()
      ).posts.createForProblem({
        problemId: await postProblem(ctx, positionals),
        type: postType(values),
        title: required(values, "title"),
        content: await requiredContent(ctx, values),
      });
      ctx.out(`Posted ${post.id}.`);
      return post;
    },
  },
  {
    path: ["posts", "update"],
    summary: "Edit the title or text of your post",
    usage: "<postId> [--title <title>] [--content <text> | --file <path|->]",
    positionals: 1,
    options: { title: { type: "string", description: "The new title" }, ...contentOptions },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "postId");
      const patch = nothingToChange({
        title: str(values, "title"),
        content: await textFrom(ctx, values, { text: "content", file: "file" }),
      });
      const post = await (await ctx.client()).posts.update({ id, ...patch });
      ctx.out(`Updated ${post.id}.`);
      return post;
    },
  },
  {
    path: ["posts", "delete"],
    summary: "Delete your post (needs --yes)",
    usage: "<postId> --yes",
    positionals: 1,
    options: yesOption,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "postId");
      const client = await ctx.client();
      if (values.yes !== true) {
        const post = await client.posts.get({ id });
        return confirm(ctx, values, `delete post ${id}: "${post.title}"`, {
          deleted: false,
          post: { id, title: post.title },
        });
      }
      await client.posts.delete({ id });
      ctx.out(`Deleted post ${id}.`);
      return { deleted: true, post: { id } };
    },
  },
  {
    path: ["posts", "vote"],
    summary: "Upvote, downvote or clear your vote on a post",
    usage: "<postId> up|down|clear",
    positionals: 2,
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "postId");
      const direction = arg(positionals, 1, "up|down|clear");
      const value = Object.hasOwn(VOTES, direction) ? VOTES[direction] : undefined;
      if (value === undefined) {
        throw new UsageError(`The vote must be up, down or clear, got ${direction}.`);
      }
      const result = await (await ctx.client()).posts.vote({ id, value });
      ctx.out(`Score ${String(result.voteScore)}, your vote ${String(result.viewerVote)}.`);
      return result;
    },
  },
  {
    path: ["posts", "report"],
    summary: "Report a post to the moderators",
    usage: "<postId> --reason <text>",
    positionals: 1,
    options: reasonOption,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "postId");
      const report = await (await ctx.client()).posts.report({ id, reason: reason(values) });
      ctx.out(`Reported post ${id}.`);
      return report;
    },
  },
  {
    path: ["comments", "add"],
    summary: "Comment on a post, or reply to a comment with --reply-to",
    usage: "<postId> (<text>... | --content <text> | --file <path|->) [--reply-to <commentId>]",
    positionals: Infinity,
    options: {
      "reply-to": { type: "string", description: "Reply to this comment id" },
      ...contentOptions,
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "postId");
      const words = positionals.slice(1).join(" ");
      const flagged = await textFrom(ctx, values, { text: "content", file: "file" });
      if (words && flagged !== undefined) {
        throw new UsageError("Pass the text as arguments or with --content/--file, not both.");
      }
      const content = words || flagged;
      if (content === undefined) throw new UsageError(CONTENT_HINT);
      const { body: comment } = await (
        await ctx.client()
      ).posts.addComment({ id, content, parentId: str(values, "reply-to") });
      ctx.out(`Commented ${comment.id}.`);
      return comment;
    },
  },
  {
    path: ["comments", "delete"],
    summary: "Delete your comment (needs --yes)",
    usage: "<commentId> --yes",
    positionals: 1,
    options: yesOption,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "commentId");
      const preview = confirm(ctx, values, `delete comment ${id}`, {
        deleted: false,
        comment: { id },
      });
      if (preview) return preview;
      await (await ctx.client()).posts.deleteComment({ id });
      ctx.out(`Deleted comment ${id}.`);
      return { deleted: true, comment: { id } };
    },
  },
  {
    path: ["comments", "report"],
    summary: "Report a comment to the moderators",
    usage: "<commentId> --reason <text>",
    positionals: 1,
    options: reasonOption,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "commentId");
      const report = await (
        await ctx.client()
      ).posts.reportComment({ id, reason: reason(values) });
      ctx.out(`Reported comment ${id}.`);
      return report;
    },
  },
];
