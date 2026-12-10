import { z } from "zod";

import { examCreateSchema, examUpdateSchema } from "../../schemas/exam";
import { latePenaltyRuleSchema } from "../../schemas/assessment-adjustments";
import {
  ipViolationModeSchema,
  ipViolationTypeSchema,
  languageSchema,
  scoreboardModeSchema,
} from "../../types";
import { cli, isoDate, op, page } from "../base";

const tags = ["Exams"];
const id = z.string().trim().min(1).max(128);
const examIdParam = z.object({ examId: id });
const examStatus = z.enum(["draft", "upcoming", "running", "ended"]);

export const examListItemSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  courseTitle: z.string(),
  title: z.string(),
  status: examStatus,
  startsAt: isoDate,
  endsAt: isoDate,
});

export const examSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  title: z.string(),
  summary: z.string(),
  status: examStatus,
  startsAt: isoDate,
  dueAt: isoDate.nullable(),
  endsAt: isoDate,
  latePenalty: latePenaltyRuleSchema.nullable(),
  scoreboardMode: scoreboardModeSchema,
  allowedLanguages: z.array(languageSchema),
  submitCooldownSec: z.number().int(),
  examPasswordEnabled: z.boolean(),
  pageLockEnabled: z.boolean(),
  ipWhitelistEnabled: z.boolean(),
  ipWhitelist: z.array(z.string()),
  ipBindingEnabled: z.boolean(),
  ipViolationMode: ipViolationModeSchema,
  totalPoints: z.number(),
  gradingRevision: z.number().int(),
  gradingPending: z.boolean(),
  registeredCount: z.number().int(),
  totalStudents: z.number().int(),
  problems: z.array(
    z.object({
      problemId: z.string(),
      letter: z.string(),
      ordinal: z.number().int(),
      displayId: z.number().nullable(),
      title: z.string(),
      points: z.number(),
    }),
  ),
});

export const examCandidateSchema = z.object({
  membershipId: z.string(),
  userId: z.string().nullable(),
  username: z.string(),
  name: z.string(),
  state: z.enum(["idle", "active", "submitted"]),
  startedAt: isoDate.nullable(),
  submittedAt: isoDate.nullable(),
  leaveAttempts: z.number().int(),
  ipPin: z.string().nullable(),
  ipViolations: z.number().int(),
  lastIpViolationAt: isoDate.nullable(),
});

export const examIpViolationSchema = z.object({
  id: z.string(),
  userId: z.string(),
  handle: z.string(),
  name: z.string(),
  violationType: ipViolationTypeSchema,
  expectedIp: z.string().nullable(),
  actualIp: z.string(),
  createdAt: isoDate,
});

export const examResultsSchema = z.object({
  problems: z.array(
    z.object({
      problemId: z.string(),
      letter: z.string(),
      title: z.string(),
      points: z.number(),
    }),
  ),
  rows: z.array(
    z.object({
      membershipId: z.string().nullable(),
      userId: z.string().nullable(),
      username: z.string(),
      name: z.string(),
      total: z.number(),
      cells: z.array(
        z.object({
          problemId: z.string(),
          score: z.number().nullable(),
          attempts: z.number().int(),
          state: z.enum(["ac", "partial", "zero", "empty"]),
        }),
      ),
    }),
  ),
  stats: z.object({
    studentCount: z.number().int(),
    submitted: z.number().int(),
    totalPoints: z.number(),
    average: z.number(),
    median: z.number(),
    max: z.number(),
    min: z.number(),
  }),
});

export const examChangeSchema = examUpdateSchema.safeExtend({
  examId: id,
  status: z.literal("published").optional(),
});

const studentParam = examIdParam.extend({ userId: id });

export const exams = {
  entryAttempt: op
    .route({
      method: "POST",
      path: "/exams/{examId}/entry-attempt",
      tags,
      summary: "Check that this browser may enter the exam, recording an IP violation if not",
      successStatus: 204,
    })
    .input(examIdParam),
  list: cli
    .route({
      method: "GET",
      path: "/exams",
      tags,
      summary: "Exams in the user's courses, with times and status only",
    })
    .input(
      z.object({
        courseId: id.optional(),
        status: z.enum(["all", "upcoming", "running", "ended", "draft"]).default("all"),
      }),
    )
    .output(page(examListItemSchema)),
  get: cli
    .route({
      method: "GET",
      path: "/exams/{examId}",
      tags,
      summary: "Exam settings and problems, for course staff",
    })
    .input(examIdParam)
    .output(examSchema),
  create: cli
    .route({
      method: "POST",
      path: "/exams",
      tags,
      summary: "Create an exam in a course",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(examCreateSchema)
    .output(z.object({ headers: z.object({ location: z.string() }), body: examSchema })),
  update: cli
    .route({
      method: "PATCH",
      path: "/exams/{examId}",
      tags,
      summary: "Change exam settings, problems and points, or publish it",
    })
    .input(examChangeSchema)
    .output(examSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/exams/{examId}",
      tags,
      summary: "Delete a draft exam",
      successStatus: 204,
    })
    .input(examIdParam),
  candidates: cli
    .route({
      method: "GET",
      path: "/exams/{examId}/candidates",
      tags,
      summary: "Course students with their exam session, IP pin and violations",
    })
    .input(examIdParam)
    .output(page(examCandidateSchema)),
  ipViolations: cli
    .route({
      method: "GET",
      path: "/exams/{examId}/ip-violations",
      tags,
      summary: "Recent IP rule violations, newest first",
    })
    .input(examIdParam)
    .output(page(examIpViolationSchema)),
  resetIpBinding: cli
    .route({
      method: "DELETE",
      path: "/exams/{examId}/ip-bindings/{userId}",
      tags,
      summary: "Clear a student's IP pin and allow ten minutes from any address",
      successStatus: 204,
    })
    .input(studentParam),
  releaseSession: cli
    .route({
      method: "DELETE",
      path: "/exams/{examId}/sessions/{userId}",
      tags,
      summary: "End a student's active exam session",
      successStatus: 204,
    })
    .input(studentParam),
  results: cli
    .route({
      method: "GET",
      path: "/exams/{examId}/results",
      tags,
      summary: "Per-student scores and class statistics",
    })
    .input(examIdParam)
    .output(examResultsSchema),
};
