import { z } from "zod";

import { cli, isoDate, page } from "../base";

const tags = ["Courses"];
const courseRole = z.enum(["teacher", "ta", "student"]);
const courseIdParam = z.object({ courseId: z.string().trim().min(1).max(128) });

export const courseCardSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  ownerDisplayName: z.string(),
  role: courseRole,
  archived: z.boolean(),
  academicYear: z.number().nullable(),
  semester: z.number().nullable(),
  studentCount: z.number(),
  assignmentCount: z.number(),
  examCount: z.number(),
  openAssignments: z.number(),
  upcomingExams: z.number(),
});

export const announcementSchema = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
  createdAt: isoDate,
  authorName: z.string(),
  pinned: z.boolean(),
  published: z.boolean(),
  expiresAt: isoDate.nullable(),
});

export const courseSchema = z.object({
  id: z.string(),
  title: z.string(),
  academicYear: z.number().nullable(),
  semester: z.number().nullable(),
  archived: z.boolean(),
  ownerDisplayName: z.string(),
  studentCount: z.number(),
  isManager: z.boolean(),
  announcements: z.array(announcementSchema),
});

export const courses = {
  list: cli
    .route({
      method: "GET",
      path: "/courses",
      tags,
      summary: "Courses the signed-in user belongs to",
    })
    .output(page(courseCardSchema)),
  get: cli
    .route({ method: "GET", path: "/courses/{courseId}", tags, summary: "Course overview" })
    .input(courseIdParam)
    .output(courseSchema),
};
