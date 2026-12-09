import { z } from "zod";

import {
  clarificationCreateSchema,
  clarificationTemplateSchema,
} from "../../schemas/clarification";
import { cli, idParam, isoDate, page } from "../base";

const contextId = z.string().trim().min(1).max(128).optional();
const person = z.object({ id: z.string(), username: z.string(), name: z.string() });

export const clarificationSchema = z.object({
  id: z.string(),
  contextType: z.enum(["assignment", "exam", "contest"]),
  contextId: z.string(),
  problemId: z.string().nullable(),
  problem: z.object({ id: z.string(), title: z.string() }).nullable(),
  questionText: z.string(),
  answerText: z.string().nullable(),
  state: z.enum(["pending", "answered", "dismissed"]),
  isPublic: z.boolean(),
  isMine: z.boolean(),
  askedByUserId: z.string().nullable(),
  askedBy: person.nullable(),
  answeredByUserId: z.string().nullable(),
  answeredBy: person.nullable(),
  answeredAt: isoDate.nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
});

const tags = ["Clarifications"];

export const clarifications = {
  list: cli
    .route({
      method: "GET",
      path: "/clarifications",
      tags,
      summary: "Clarifications of one assignment, exam or contest",
    })
    .input(
      z
        .object({
          assignmentId: contextId,
          examId: contextId,
          contestId: contextId,
          since: isoDate.optional(),
        })
        .refine((v) => [v.assignmentId, v.examId, v.contestId].filter(Boolean).length === 1, {
          message: "Give exactly one of assignmentId, examId or contestId.",
        }),
    )
    .output(page(clarificationSchema)),
  get: cli
    .route({ method: "GET", path: "/clarifications/{id}", tags, summary: "One clarification" })
    .input(idParam)
    .output(clarificationSchema),
  create: cli
    .route({
      method: "POST",
      path: "/clarifications",
      tags,
      summary: "Ask a question",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(clarificationCreateSchema)
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: clarificationSchema,
      }),
    ),
  answer: cli
    .route({
      method: "PUT",
      path: "/clarifications/{id}/answer",
      tags,
      summary: "Answer a question with text, or publicly with a standard reply",
    })
    .input(
      idParam
        .extend({
          answerText: z.string().trim().min(1).max(1000).optional(),
          template: clarificationTemplateSchema.optional(),
          isPublic: z.boolean().default(false),
        })
        .refine((v) => (v.answerText === undefined) !== (v.template === undefined), {
          message: "Give exactly one of answerText or template.",
        }),
    )
    .output(clarificationSchema),
  dismiss: cli
    .route({
      method: "PATCH",
      path: "/clarifications/{id}",
      tags,
      summary: "Dismiss a question without answering",
    })
    .input(idParam.extend({ state: z.literal("dismissed") }))
    .output(clarificationSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/clarifications/{id}",
      tags,
      summary: "Delete a question",
      successStatus: 204,
    })
    .input(idParam),
};
