import { z } from "zod";

import { activityProblemsSchema } from "../../schemas/activity-grading";
import { latePenaltyRuleSchema } from "../../schemas/assessment-adjustments";
import { assessmentUpdateSchema } from "../../schemas/course";
import { supportedLanguages } from "../../types";
import { cli, isoDate, page } from "../base";

const tags = ["Assignments"];
const assignmentStatus = z.enum(["draft", "upcoming", "open", "closed"]);
const id = z.string().trim().min(1).max(128);
const assignmentIdParam = z.object({ assignmentId: id });

export const assignmentListItemSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  courseTitle: z.string(),
  title: z.string(),
  status: assignmentStatus,
  opensAt: isoDate,
  dueAt: isoDate.nullable(),
  closesAt: isoDate,
  problemCount: z.number(),
});

export const assignmentProblemSchema = z.object({
  problemId: z.string(),
  letter: z.string(),
  displayId: z.number().nullable(),
  title: z.string(),
  points: z.number(),
  myStatus: z
    .object({
      bestScore: z.number().nullable(),
      attempts: z.number(),
      lastSubmissionAt: isoDate.nullable(),
      state: z.enum(["ac", "partial", "attempted", "none"]),
      overridden: z.boolean(),
    })
    .nullable(),
});

export const assignmentSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  courseTitle: z.string(),
  title: z.string(),
  summary: z.string(),
  status: assignmentStatus,
  opensAt: isoDate,
  dueAt: isoDate.nullable(),
  closesAt: isoDate,
  maxAttemptsPerDay: z.number().nullable(),
  attemptResetMinuteOfDay: z.number().nullable(),
  allowedLanguages: z.array(z.enum(supportedLanguages)),
  latePenalty: latePenaltyRuleSchema.nullable(),
  totalPoints: z.number(),
  gradingRevision: z.number().int(),
  myScore: z.number(),
  isManager: z.boolean(),
  problems: z.array(assignmentProblemSchema),
});

export const submissionsMatrixSchema = z.object({
  problems: z.array(
    z.object({
      problemId: z.string(),
      letter: z.string(),
      ordinal: z.number().int(),
      title: z.string(),
      points: z.number(),
      rawMaxScore: z.number().optional(),
    }),
  ),
  rows: z.array(
    z.object({
      rowId: z.string(),
      courseMembershipId: z.string().nullable(),
      userId: z.string().nullable(),
      displayName: z.string(),
      handle: z.string(),
      cells: z.array(
        z.object({
          problemId: z.string(),
          score: z.number().nullable(),
          attempts: z.number().int(),
          state: z.enum(["ac", "partial", "zero", "empty"]),
          practiceScore: z.number().nullable(),
          practiceAttempts: z.number().int(),
        }),
      ),
      total: z.number(),
    }),
  ),
  totalPoints: z.number(),
  studentCount: z.number().int(),
});

export const assignmentCreateSchema = z.object({
  courseId: id,
  title: z.string().trim().min(1).max(120),
  opensAt: isoDate,
  dueAt: isoDate,
  closesAt: isoDate.optional(),
  latePenalty: latePenaltyRuleSchema.nullable().default(null),
  allowedLanguages: z.array(z.enum(supportedLanguages)).max(8).default([]),
  maxAttemptsPerDay: z.number().int().min(1).max(999).nullable().optional(),
  attemptResetMinuteOfDay: z.number().int().min(0).max(1439).nullable().optional(),
  problems: activityProblemsSchema.default([]),
  status: z.enum(["draft", "published"]).default("draft"),
});

export const assignments = {
  list: cli
    .route({
      method: "GET",
      path: "/assignments",
      tags,
      summary: "Assignments across the user's courses, or in one course",
    })
    .input(
      z.object({
        courseId: z.string().trim().min(1).max(128).optional(),
        status: z.enum(["all", "open", "upcoming", "closed"]).default("all"),
      }),
    )
    .output(page(assignmentListItemSchema)),
  get: cli
    .route({
      method: "GET",
      path: "/assignments/{assignmentId}",
      tags,
      summary: "Assignment detail",
    })
    .input(assignmentIdParam)
    .output(assignmentSchema),
  create: cli
    .route({
      method: "POST",
      path: "/assignments",
      tags,
      summary: "Create an assignment in a course",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(assignmentCreateSchema)
    .output(z.object({ headers: z.object({ location: z.string() }), body: assignmentSchema })),
  update: cli
    .route({
      method: "PATCH",
      path: "/assignments/{assignmentId}",
      tags,
      summary:
        "Edit, reschedule, set problems and points, extend the deadline, publish or revert to draft",
    })
    .input(
      assessmentUpdateSchema.safeExtend({
        assignmentId: id,
        status: z.enum(["draft", "published"]).optional(),
      }),
    )
    .output(assignmentSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/assignments/{assignmentId}",
      tags,
      summary: "Delete a draft assignment",
      successStatus: 204,
    })
    .input(assignmentIdParam),
  matrix: cli
    .route({
      method: "GET",
      path: "/assignments/{assignmentId}/matrix",
      tags,
      summary: "Live per-student, per-problem results for course staff",
    })
    .input(assignmentIdParam)
    .output(submissionsMatrixSchema),
};
