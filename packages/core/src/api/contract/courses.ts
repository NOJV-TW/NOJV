import { z } from "zod";

import { copyCourseSchema, courseCreateSchema } from "../../schemas/course";
import { problemStatusSchema, problemVisibilitySchema } from "../../types";
import { cli, cursorParam, isoDate, limitParam, page } from "../base";

const tags = ["Courses"];
const courseRole = z.enum(["teacher", "ta", "student"]);
const id = z.string().trim().min(1).max(128);
const courseIdParam = z.object({ courseId: id });
const academicYear = z.number().int().min(100).max(999);
const semester = z.number().int().min(1).max(3);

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

export const courseRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  academicYear: z.number().nullable(),
  semester: z.number().nullable(),
  archived: z.boolean(),
});

export const courseRolloverSchema = z.object({
  title: z.string(),
  academicYear: z.number().nullable(),
  semester: z.number().nullable(),
  scheduleRevision: z.string(),
  sourceStart: z.iso.date(),
  activities: z.array(
    z.object({
      key: z.string(),
      kind: z.enum(["assignment", "exam"]),
      title: z.string(),
      start: isoDate,
      due: isoDate.nullable(),
      end: isoDate,
      problems: z.number().int(),
    }),
  ),
});

const announcementInput = {
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(20_000),
  pinned: z.boolean(),
  expiresAt: isoDate.nullable(),
};

export const memberSchema = z.object({
  membershipId: z.string(),
  userId: z.string().nullable(),
  name: z.string(),
  username: z.string().nullable(),
  email: z.string().nullable(),
  role: courseRole,
  isPending: z.boolean(),
  joinedAt: isoDate,
  canRemove: z.boolean(),
  canChangeRole: z.boolean(),
  canCorrectUsername: z.boolean(),
});

export const courseAnalyticsSchema = z.object({
  assessmentSummaries: z.array(
    z.object({
      assessmentId: z.string(),
      title: z.string(),
      problemCount: z.number(),
      studentCount: z.number(),
      avgScore: z.number(),
      completionRate: z.number(),
    }),
  ),
  hardestProblems: z.array(
    z.object({
      problemId: z.string(),
      displayId: z.number().nullable(),
      title: z.string(),
      attempters: z.number(),
      solvers: z.number(),
      acRate: z.number(),
    }),
  ),
  studentsAtRisk: z.array(
    z.object({
      membershipId: z.string(),
      userId: z.string().nullable(),
      name: z.string(),
      username: z.string().nullable(),
      reason: z.enum(["no_submissions", "all_zero"]),
    }),
  ),
  verdictDistribution: z.array(z.object({ status: z.string(), count: z.number() })),
  studentCount: z.number(),
  assessmentCount: z.number(),
});

const activityRef = z.object({ id: z.string(), title: z.string() });

export const courseProblemSchema = z.object({
  id: z.string(),
  displayId: z.number().nullable(),
  title: z.string(),
  visibility: problemVisibilitySchema,
  status: problemStatusSchema,
  author: z
    .object({ id: z.string(), name: z.string(), username: z.string().nullable() })
    .nullable(),
  forkedFromProblemId: z.string().nullable(),
  canEdit: z.boolean(),
  canRemove: z.boolean(),
  assignments: z.array(activityRef),
  exams: z.array(activityRef),
});

export const gradebookSchema = z.object({
  columns: z.array(
    z.object({
      contextType: z.enum(["assignment", "exam"]),
      contextId: z.string(),
      contextTitle: z.string(),
      problems: z.array(
        z.object({
          problemId: z.string(),
          ordinal: z.number().int(),
          title: z.string(),
          maxScore: z.number(),
          rawMaxScore: z.number(),
        }),
      ),
      maxTotal: z.number(),
    }),
  ),
  rows: z.array(
    z.object({
      membershipId: z.string(),
      userId: z.string().nullable(),
      name: z.string(),
      username: z.string().nullable(),
      cells: z.record(z.string(), z.number().nullable()),
      total: z.number(),
    }),
  ),
  maxTotal: z.number(),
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
  create: cli
    .route({
      method: "POST",
      path: "/courses",
      tags,
      summary: "Create a course",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(courseCreateSchema)
    .output(
      z.object({ headers: z.object({ location: z.string() }), body: courseRecordSchema }),
    ),
  update: cli
    .route({
      method: "PATCH",
      path: "/courses/{courseId}",
      tags,
      summary: "Change course settings or archive the course",
    })
    .input(
      courseIdParam.extend({
        title: z.string().trim().min(3).max(120).optional(),
        description: z.string().trim().min(8).max(2_000).optional(),
        academicYear: academicYear.nullable().optional(),
        semester: semester.nullable().optional(),
        archived: z.boolean().optional(),
      }),
    )
    .output(courseRecordSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/courses/{courseId}",
      tags,
      summary: "Delete a course that has no submissions",
      successStatus: 204,
    })
    .input(courseIdParam),
  rollover: cli
    .route({
      method: "GET",
      path: "/courses/{courseId}/rollover",
      tags,
      summary: "Schedule preview for copying a course",
    })
    .input(courseIdParam)
    .output(courseRolloverSchema),
  copy: cli
    .route({
      method: "POST",
      path: "/courses/{courseId}/copies",
      tags,
      summary: "Create a new course from this one, shifting its schedule",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(
      copyCourseSchema.extend({
        courseId: id,
        adjustments: copyCourseSchema.shape.adjustments.default({}),
      }),
    )
    .output(
      z.object({ headers: z.object({ location: z.string() }), body: courseRecordSchema }),
    ),
  announcements: cli
    .route({
      method: "GET",
      path: "/courses/{courseId}/announcements",
      tags,
      summary: "Current course announcements",
    })
    .input(courseIdParam.extend({ limit: limitParam, cursor: cursorParam }))
    .output(page(announcementSchema)),
  createAnnouncement: cli
    .route({
      method: "POST",
      path: "/courses/{courseId}/announcements",
      tags,
      summary: "Post a course announcement",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(
      courseIdParam.extend({
        ...announcementInput,
        pinned: announcementInput.pinned.default(false),
        expiresAt: announcementInput.expiresAt.default(null),
      }),
    )
    .output(
      z.object({ headers: z.object({ location: z.string() }), body: announcementSchema }),
    ),
  updateAnnouncement: cli
    .route({
      method: "PATCH",
      path: "/courses/{courseId}/announcements/{announcementId}",
      tags,
      summary: "Edit, pin or unpin a course announcement",
    })
    .input(
      courseIdParam.extend({
        announcementId: id,
        title: announcementInput.title.optional(),
        content: announcementInput.content.optional(),
        pinned: announcementInput.pinned.optional(),
        expiresAt: announcementInput.expiresAt.optional(),
      }),
    )
    .output(announcementSchema),
  deleteAnnouncement: cli
    .route({
      method: "DELETE",
      path: "/courses/{courseId}/announcements/{announcementId}",
      tags,
      summary: "Delete a course announcement",
      successStatus: 204,
    })
    .input(courseIdParam.extend({ announcementId: id })),
  members: cli
    .route({
      method: "GET",
      path: "/courses/{courseId}/members",
      tags,
      summary: "Course members",
    })
    .input(courseIdParam)
    .output(page(memberSchema)),
  addMembers: cli
    .route({
      method: "POST",
      path: "/courses/{courseId}/members",
      tags,
      summary: "Add members by username; unknown usernames wait as pending members",
    })
    .input(
      courseIdParam.extend({
        usernames: z.array(z.string().trim().min(1).max(64)).min(1).max(2_000),
        role: z.enum(["student", "ta"]).default("student"),
      }),
    )
    .output(
      z.object({
        added: z.number().int(),
        pendingCreated: z.number().int(),
        skipped: z.number().int(),
        reactivated: z.number().int(),
      }),
    ),
  updateMember: cli
    .route({
      method: "PATCH",
      path: "/courses/{courseId}/members/{membershipId}",
      tags,
      summary: "Change a member's role or correct a pending username",
    })
    .input(
      courseIdParam.extend({
        membershipId: id,
        role: courseRole.optional(),
        username: z.string().trim().min(3).max(64).optional(),
      }),
    )
    .output(memberSchema),
  removeMember: cli
    .route({
      method: "DELETE",
      path: "/courses/{courseId}/members/{membershipId}",
      tags,
      summary: "Remove a member from the course",
      successStatus: 204,
    })
    .input(courseIdParam.extend({ membershipId: id })),
  analytics: cli
    .route({
      method: "GET",
      path: "/courses/{courseId}/analytics",
      tags,
      summary: "Class analytics for course staff",
    })
    .input(courseIdParam)
    .output(courseAnalyticsSchema),
  problems: cli
    .route({
      method: "GET",
      path: "/courses/{courseId}/problems",
      tags,
      summary: "The course problem library",
    })
    .input(courseIdParam)
    .output(page(courseProblemSchema)),
  addProblems: cli
    .route({
      method: "POST",
      path: "/courses/{courseId}/problems",
      tags,
      summary:
        "Add problems to the course library; private problems are copied into the course",
    })
    .input(courseIdParam.extend({ problemIds: z.array(id).min(1).max(100) }))
    .output(z.object({ problemIds: z.array(z.string()) })),
  removeProblem: cli
    .route({
      method: "DELETE",
      path: "/courses/{courseId}/problems/{problemId}",
      tags,
      summary: "Remove an unused problem from the course library",
      successStatus: 204,
    })
    .input(courseIdParam.extend({ problemId: id })),
  grades: cli
    .route({
      method: "GET",
      path: "/courses/{courseId}/grades",
      tags,
      summary: "Course gradebook; students see their own row",
    })
    .input(courseIdParam)
    .output(gradebookSchema),
  gradesCsv: cli
    .route({
      method: "GET",
      path: "/courses/{courseId}/grades.csv",
      tags,
      summary: "Course gradebook as CSV",
    })
    .input(courseIdParam)
    .output(z.file().mime("text/csv")),
};
