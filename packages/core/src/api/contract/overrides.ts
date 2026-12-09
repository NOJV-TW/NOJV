import { z } from "zod";

import { scoreOverrideCreateSchema } from "../../schemas/score-override";
import { cli, isoDate, page } from "../base";

const tags = ["Grading"];
const id = z.string().trim().min(1).max(128);

export const gradingContextQuery = z
  .object({ assignmentId: id.optional(), examId: id.optional() })
  .refine((value) => (value.assignmentId === undefined) !== (value.examId === undefined), {
    message: "Pass exactly one of assignmentId or examId.",
  });

const gradingSubject = {
  courseMembershipId: z.string(),
  problemId: z.string(),
  assignmentId: z.string().nullable(),
  examId: z.string().nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
};

const studentFields = {
  username: z.string().nullable(),
  name: z.string().nullable(),
  problemTitle: z.string(),
};

export const scoreOverrideSchema = z.object({
  id: z.string(),
  ...gradingSubject,
  overrideScore: z.number().int(),
  reason: z.string(),
  createdByUserId: z.string().nullable(),
  updatedByUserId: z.string().nullable(),
});

export const scoreOverrideListItemSchema = scoreOverrideSchema.extend(studentFields);

export const feedbackSchema = z.object({
  id: z.string(),
  ...gradingSubject,
  comment: z.string(),
  authorUserId: z.string().nullable(),
});

export const feedbackListItemSchema = feedbackSchema.extend(studentFields);

export const overrides = {
  list: cli
    .route({
      method: "GET",
      path: "/overrides",
      tags,
      summary: "Score overrides in an assignment or exam",
    })
    .input(gradingContextQuery)
    .output(page(scoreOverrideListItemSchema)),
  create: cli
    .route({
      method: "POST",
      path: "/overrides",
      tags,
      summary: "Override a student's score on one problem",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(scoreOverrideCreateSchema)
    .output(
      z.object({ headers: z.object({ location: z.string() }), body: scoreOverrideSchema }),
    ),
  update: cli
    .route({
      method: "PATCH",
      path: "/overrides/{id}",
      tags,
      summary: "Change a score override",
    })
    .input(
      z.object({
        id,
        overrideScore: z.number().int().min(0).optional(),
        reason: z.string().trim().min(1).max(500).optional(),
      }),
    )
    .output(scoreOverrideSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/overrides/{id}",
      tags,
      summary: "Remove a score override",
      successStatus: 204,
    })
    .input(z.object({ id })),
};
