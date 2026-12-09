import { NotFoundError, postDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";
import { requireProblemPostAccess, requireViewablePost } from "#lib/server/post-access.js";

import { api } from "../procedure";

const p = api.posts;

interface PostAuthor {
  username: string | null;
  name: string;
}

interface PostRow {
  id: string;
  type: "editorial" | "discussion";
  problemId: string;
  title: string;
  authorId: string;
  author: PostAuthor;
  createdAt: Date;
  updatedAt: Date;
  voteScore: number;
  viewerVote: number;
}

interface CommentRow {
  id: string;
  postId: string;
  parentId: string | null;
  authorId: string;
  author: PostAuthor;
  content: string;
  createdAt: Date;
}

interface ReportRow {
  id: string;
  postId: string | null;
  commentId: string | null;
  reason: string;
  status: "open" | "resolved" | "dismissed";
  createdAt: Date;
}

function toListItem(row: PostRow) {
  return {
    id: row.id,
    type: row.type,
    problemId: row.problemId,
    title: row.title,
    authorId: row.authorId,
    author: { username: row.author.username, name: row.author.name },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    voteScore: row.voteScore,
    viewerVote: row.viewerVote,
  };
}

function toPost(row: PostRow & { content: string }) {
  return { ...toListItem(row), content: row.content };
}

async function loadPost(id: string, viewerId: string) {
  const post = await postDomain.getPostById(id, viewerId);
  if (!post) throw new NotFoundError("Post not found.");
  return toPost(post);
}

function toComment(row: CommentRow, deleted = false) {
  return {
    id: row.id,
    postId: row.postId,
    parentId: row.parentId,
    authorId: row.authorId,
    author: { username: row.author.username, name: row.author.name },
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    deleted,
  };
}

function toReport(row: ReportRow) {
  return {
    id: row.id,
    postId: row.postId,
    commentId: row.commentId,
    reason: row.reason,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

export const posts = {
  listForProblem: p.listForProblem.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireProblemPostAccess(actor, input.problemId, input.type);
    const result = await postDomain.listPostsPage({
      problemId: input.problemId,
      type: input.type,
      viewerId: actor.userId,
      page: Math.max(1, Number.parseInt(input.cursor ?? "1", 10) || 1),
      pageSize: input.limit ?? 20,
      sort: input.sort,
    });
    return {
      items: result.items.map((row) => ({
        ...toListItem(row),
        commentCount: row.commentCount,
      })),
      nextCursor: result.page * result.pageSize < result.total ? String(result.page + 1) : null,
      totalCount: result.total,
    };
  }),
  createForProblem: p.createForProblem.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const created = await postDomain.createPost(actor, {
      type: input.type,
      problemId: input.problemId,
      title: input.title,
      content: input.content,
    });
    return {
      headers: { location: `/api/posts/${created.id}` },
      body: await loadPost(created.id, actor.userId),
    };
  }),
  get: p.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return toPost(await requireViewablePost(input.id, actor));
  }),
  update: p.update.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await postDomain.updatePost(actor, input.id, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
    });
    return loadPost(input.id, actor.userId);
  }),
  delete: p.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await postDomain.softDeletePost(actor, input.id);
  }),
  vote: p.vote.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const result = await postDomain.castPostVote(actor, input.id, input.value);
    return { voteScore: result.score, viewerVote: result.viewerVote };
  }),
  listComments: p.listComments.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireViewablePost(input.id, actor);
    const rows = await postDomain.listComments(input.id);
    return { items: rows.map((row) => toComment(row, row.deleted)), nextCursor: null };
  }),
  addComment: p.addComment.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const comment = await postDomain.addComment(actor, input.id, {
      content: input.content,
      parentId: input.parentId ?? null,
    });
    return {
      headers: { location: `/api/comments/${comment.id}` },
      body: toComment(comment),
    };
  }),
  report: p.report.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return toReport(await postDomain.reportContent(actor, { postId: input.id }, input.reason));
  }),
  deleteComment: p.deleteComment.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await postDomain.softDeleteComment(actor, input.id);
  }),
  reportComment: p.reportComment.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return toReport(
      await postDomain.reportContent(actor, { commentId: input.id }, input.reason),
    );
  }),
};
