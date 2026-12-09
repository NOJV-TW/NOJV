import { z } from "zod";

import {
  contentReportSchema,
  postCommentSubmitSchema,
  postListSortSchema,
  postSubmitSchema,
  postUpdateSchema,
  postVoteSchema,
  problemPostTypeSchema,
} from "../../schemas/post";
import { cli, cursorParam, idParam, isoDate, limitParam, page } from "../base";

const tags = ["Posts"];
const ref = z.string().trim().min(1).max(128);

const postAuthorSchema = z.object({ username: z.string().nullable(), name: z.string() });

export const postSchema = z.object({
  id: z.string(),
  type: problemPostTypeSchema,
  problemId: z.string(),
  title: z.string(),
  content: z.string(),
  authorId: z.string(),
  author: postAuthorSchema,
  createdAt: isoDate,
  updatedAt: isoDate,
  voteScore: z.number().int(),
  viewerVote: z.number().int(),
});

export const postListItemSchema = postSchema
  .omit({ content: true })
  .extend({ commentCount: z.number().int() });

export const postListPageSchema = page(postListItemSchema).extend({
  totalCount: z.number().int(),
});

export const postCommentSchema = z.object({
  id: z.string(),
  postId: z.string(),
  parentId: z.string().nullable(),
  authorId: z.string(),
  author: postAuthorSchema,
  content: z.string(),
  createdAt: isoDate,
  deleted: z.boolean(),
});

export const contentReportReceiptSchema = z.object({
  id: z.string(),
  postId: z.string().nullable(),
  commentId: z.string().nullable(),
  reason: z.string(),
  status: z.enum(["open", "resolved", "dismissed"]),
  createdAt: isoDate,
});

const created = <T extends z.ZodType>(body: T) =>
  z.object({ headers: z.object({ location: z.string() }), body });

export const posts = {
  listForProblem: cli
    .route({
      method: "GET",
      path: "/problems/{problemId}/posts",
      tags,
      summary: "List a problem's editorials or discussions",
    })
    .input(
      z.object({
        problemId: ref,
        type: problemPostTypeSchema,
        sort: postListSortSchema.default("new"),
        limit: limitParam,
        cursor: cursorParam,
      }),
    )
    .output(postListPageSchema),
  createForProblem: cli
    .route({
      method: "POST",
      path: "/problems/{problemId}/posts",
      tags,
      summary: "Write an editorial or start a discussion",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(postSubmitSchema.extend({ problemId: ref, type: problemPostTypeSchema }))
    .output(created(postSchema)),
  get: cli
    .route({ method: "GET", path: "/posts/{id}", tags, summary: "Read a post" })
    .input(idParam)
    .output(postSchema),
  update: cli
    .route({ method: "PATCH", path: "/posts/{id}", tags, summary: "Edit your post" })
    .input(postUpdateSchema.safeExtend(idParam.shape))
    .output(postSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/posts/{id}",
      tags,
      summary: "Delete your post",
      successStatus: 204,
    })
    .input(idParam),
  vote: cli
    .route({
      method: "PUT",
      path: "/posts/{id}/vote",
      tags,
      summary: "Upvote, downvote or clear your vote on a post",
    })
    .input(idParam.extend(postVoteSchema.shape))
    .output(z.object({ voteScore: z.number().int(), viewerVote: z.number().int() })),
  listComments: cli
    .route({
      method: "GET",
      path: "/posts/{id}/comments",
      tags,
      summary: "List a post's comments and replies",
    })
    .input(idParam)
    .output(page(postCommentSchema)),
  addComment: cli
    .route({
      method: "POST",
      path: "/posts/{id}/comments",
      tags,
      summary: "Comment on a post or reply to a comment",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(idParam.extend(postCommentSubmitSchema.shape))
    .output(created(postCommentSchema)),
  report: cli
    .route({
      method: "POST",
      path: "/posts/{id}/reports",
      tags,
      summary: "Report a post to the moderators",
      successStatus: 201,
    })
    .input(idParam.extend(contentReportSchema.shape))
    .output(contentReportReceiptSchema),
  deleteComment: cli
    .route({
      method: "DELETE",
      path: "/comments/{id}",
      tags,
      summary: "Delete your comment",
      successStatus: 204,
    })
    .input(idParam),
  reportComment: cli
    .route({
      method: "POST",
      path: "/comments/{id}/reports",
      tags,
      summary: "Report a comment to the moderators",
      successStatus: 201,
    })
    .input(idParam.extend(contentReportSchema.shape))
    .output(contentReportReceiptSchema),
};
