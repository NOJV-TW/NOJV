import { z } from "zod";

import { languageSchema, submissionOperationStatusSchema } from "../../types";
import {
  submissionContextSchema,
  submissionDispatchResponseSchema,
  submissionDraftSchema,
  submissionOperationSchema,
  submissionResultSchema,
} from "../../schemas/submission";
import { cli, cursorParam, idParam, isoDate, limitParam, op, page } from "../base";

const contextKind = z.enum(["practice", "assignment", "exam", "contest"]);

export const submissionListItemSchema = z.object({
  id: z.string(),
  language: languageSchema,
  status: submissionOperationStatusSchema,
  judgeGeneration: z.number().int(),
  updatedAt: isoDate,
  submittedAt: isoDate,
  result: submissionResultSchema.optional(),
  context: contextKind,
});

const historyRowSchema = z
  .object({
    id: z.string(),
    createdAt: isoDate,
    updatedAt: isoDate,
    judgeGeneration: z.number().int(),
    language: z.string(),
    status: z.string(),
    score: z.number().nullable(),
    runtimeMs: z.number().nullable(),
    memoryKb: z.number().nullable(),
    user: z
      .object({ username: z.string().nullable(), name: z.string() })
      .loose()
      .nullable()
      .optional(),
    problem: z
      .object({ id: z.string(), displayId: z.number().int().nullable(), title: z.string() })
      .loose()
      .optional(),
  })
  .loose();

const tags = ["Submissions"];

export const submissions = {
  create: cli
    .route({
      method: "POST",
      path: "/submissions",
      tags,
      summary: "Submit code for judging",
      successStatus: 202,
      outputStructure: "detailed",
    })
    .input(submissionDraftSchema)
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: submissionDispatchResponseSchema,
      }),
    ),
  list: cli
    .route({ method: "GET", path: "/submissions", tags, summary: "List your submissions" })
    .input(
      z.object({
        problemId: z.string().trim().min(1).max(128).optional(),
        context: submissionContextSchema.optional(),
        limit: limitParam,
        cursor: cursorParam,
      }),
    )
    .output(page(submissionListItemSchema)),
  history: cli
    .route({
      method: "GET",
      path: "/submissions/history",
      tags,
      summary:
        "Paged submission table; with context and id, every submission in an activity you manage",
    })
    .input(
      z.object({
        context: z.enum(["assignment", "exam", "contest"]).optional(),
        id: z.string().min(1).optional(),
        page: z.coerce.number().int().positive().default(1),
        snapshot: z.string().min(1).max(1024).optional(),
        filterProblemId: z.string().min(1).max(128).optional(),
        status: submissionOperationStatusSchema.optional(),
        language: languageSchema.optional(),
        contextType: z
          .enum(["practice", "assignment", "contest", "exam", "virtual"])
          .optional(),
        search: z.string().trim().max(200).optional(),
        userSearch: z.string().trim().max(200).optional(),
        ipSearch: z.string().trim().max(200).optional(),
        sort: z.enum(["createdAt", "score"]).optional(),
        order: z.enum(["asc", "desc"]).optional(),
      }),
    )
    .output(
      z.object({
        items: z.array(historyRowSchema),
        page: z.number().int(),
        pageSize: z.number().int(),
        totalCount: z.number().int(),
        totalPages: z.number().int(),
        snapshot: z.string(),
        newCount: z.number().int(),
      }),
    ),
  pending: op
    .route({
      method: "GET",
      path: "/submissions/pending",
      tags,
      summary: "Your submissions that are still being judged",
    })
    .input(z.object({ cursor: cursorParam }))
    .output(page(submissionOperationSchema)),
  status: op
    .route({
      method: "GET",
      path: "/submissions/status",
      tags,
      summary: "Status of up to 100 submissions by id",
    })
    .input(z.object({ ids: z.string().min(1).max(12_900) }))
    .output(
      z.object({
        items: z.array(submissionOperationSchema),
        unavailableIds: z.array(z.string()),
      }),
    ),
  get: cli
    .route({
      method: "GET",
      path: "/submissions/{id}",
      tags,
      summary: "Submission status and result",
    })
    .input(idParam)
    .output(submissionOperationSchema),
  source: cli
    .route({
      method: "GET",
      path: "/submissions/{id}/source",
      tags,
      summary: "Submitted source files",
    })
    .input(idParam)
    .output(
      z.object({
        language: z.string(),
        files: z.array(z.object({ path: z.string(), content: z.string() })),
      }),
    ),
};
