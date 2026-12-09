import { z } from "zod";

import { supportedLanguages } from "../../types";
import { cli, isoDate, page } from "../base";

const tags = ["Assignments"];
const assignmentStatus = z.enum(["draft", "upcoming", "open", "closed"]);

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
  allowedLanguages: z.array(z.enum(supportedLanguages)),
  totalPoints: z.number(),
  myScore: z.number(),
  isManager: z.boolean(),
  problems: z.array(assignmentProblemSchema),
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
    .input(z.object({ assignmentId: z.string().trim().min(1).max(128) }))
    .output(assignmentSchema),
};
