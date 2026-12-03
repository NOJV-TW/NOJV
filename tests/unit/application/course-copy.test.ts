import { rolloverTarget } from "../../fixtures/course-rollover";
import { courseScheduleRevision } from "../../../packages/application/src/course/schedule-revision";
import { beforeEach, describe, expect, it, vi } from "vitest";

type CreateMock = (data: Record<string, unknown>) => Promise<unknown>;

const {
  courseFindById,
  courseLockForUpdate,
  courseCreate,
  membershipFindByComposite,
  membershipCreate,
  userFindById,
  userCreate,
  userUpdate,
  assessmentListWithProblems,
  assessmentCreate,
  assessmentProblemCreate,
  examListWithProblems,
  examCreate,
  examProblemCreate,
  problemFindMany,
} = vi.hoisted(() => ({
  courseFindById: vi.fn(),
  courseLockForUpdate: vi.fn(),
  courseCreate: vi.fn<CreateMock>(),
  membershipFindByComposite: vi.fn(),
  membershipCreate: vi.fn<CreateMock>(),
  userFindById: vi.fn(),
  userCreate: vi.fn(),
  userUpdate: vi.fn(),
  assessmentListWithProblems: vi.fn(),
  assessmentCreate: vi.fn<CreateMock>(),
  assessmentProblemCreate: vi.fn<CreateMock>(),
  examListWithProblems: vi.fn(),
  examCreate: vi.fn<CreateMock>(),
  examProblemCreate: vi.fn<CreateMock>(),
  problemFindMany: vi.fn<(where: { id: { in: string[] } }) => unknown[]>(),
}));

vi.mock("../../../packages/application/src/shared/uploaded-image", () => ({
  ensurePublicProblemImageInventories: vi.fn(),
  ensureProblemImageInventory: vi.fn(),
}));

vi.mock("@nojv/db", () => {
  return {
    prismaAdapterClient: { problem: { findMany: vi.fn().mockResolvedValue([]) } },
    courseRepo: {
      withTx: () => ({
        findById: courseFindById,
        lockForUpdate: courseLockForUpdate,
        create: courseCreate,
        update: vi.fn(),
        delete: vi.fn(),
      }),
    },
    courseMembershipRepo: {
      withTx: () => ({
        findByComposite: membershipFindByComposite,
        create: membershipCreate,
        upsert: vi.fn(),
      }),
    },
    userRepo: {
      withTx: () => ({
        findById: userFindById,
        create: userCreate,
        update: userUpdate,
      }),
    },
    assessmentRepo: {
      withTx: () => ({
        listByCourseIdAllWithProblems: assessmentListWithProblems,
        findByCompositeId: vi.fn(),
        create: assessmentCreate,
      }),
    },
    assessmentProblemRepo: {
      withTx: () => ({
        create: assessmentProblemCreate,
      }),
    },
    examRepo: {
      withTx: () => ({
        findById: vi.fn(),
        listByCourseIdAllWithProblems: examListWithProblems,
        create: examCreate,
        update: vi.fn(),
      }),
    },
    examProblemRepo: {
      withTx: () => ({
        create: examProblemCreate,
        deleteByExamId: vi.fn(),
      }),
    },
    problemRepo: {
      withTx: () => ({ findMany: problemFindMany, lockForUpdate: vi.fn() }),
    },
    courseProblemRepo: { withTx: () => ({ add: vi.fn() }) },
    runTransaction: <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
      fn({
        $queryRaw: vi.fn(),
        courseProblem: { findMany: vi.fn().mockResolvedValue([]) },
      }),
  };
});

import { ForbiddenError, NotFoundError, courseDomain } from "@nojv/application";

const { copyCourse } = courseDomain;

const teacherActor = {
  userId: "usr_teacher",
  username: "teacher",
  platformRole: "teacher" as const,
  displayName: "Mx Teacher",
  email: "teacher@example.com",
};

const studentActor = {
  userId: "usr_student",
  username: "student",
  platformRole: "student" as const,
  displayName: "Student One",
  email: "student@example.com",
};

const adminActor = {
  userId: "usr_admin",
  username: "admin",
  platformRole: "admin" as const,
  displayName: "Admin",
  email: "admin@example.com",
};

const sourceCourse = {
  id: "course_source",
  title: "Algorithms 101",
  description: "Intro course",
  ownerId: "usr_teacher",
  archived: false,
  createdAt: new Date("2025-09-01T00:00:00Z"),
  updatedAt: new Date("2025-09-01T00:00:00Z"),
};

const assessmentRow = {
  id: "asm_hw1",
  courseId: "course_source",
  title: "Homework 1",
  summary: "First homework",
  status: "published" as const,
  opensAt: new Date("2025-09-05T00:00:00Z"),
  dueAt: new Date("2025-09-12T00:00:00Z"),
  closesAt: new Date("2025-09-14T00:00:00Z"),
  maxAttemptsPerDay: 5,
  allowedLanguages: ["python", "cpp"],
  adjustmentRules: [{ kind: "late_penalty_decay", halfLifeHours: 24 }],
  plagiarismStatus: null,
  problems: [
    { problemId: "prob_a", ordinal: 1, points: 100 },
    { problemId: "prob_b", ordinal: 2, points: 200 },
  ],
};

const examRow = {
  id: "exam_mid",
  courseId: "course_source",
  title: "Midterm",
  summary: "Midterm exam",
  status: "published" as const,
  startsAt: new Date("2025-10-15T09:00:00Z"),
  dueAt: null,
  endsAt: new Date("2025-10-15T12:00:00Z"),
  scoringMode: "point_sum" as const,
  scoreboardMode: "hidden" as const,
  submitCooldownSec: 30,
  allowedLanguages: ["python"],
  pageLockEnabled: true,
  ipWhitelistEnabled: true,
  ipBindingEnabled: false,
  ipWhitelist: ["10.0.0.0/8"],
  ipViolationMode: "block" as const,
  problems: [{ problemId: "prob_c", ordinal: 1, points: 150 }],
};

const defaultTarget = rolloverTarget(
  "Algorithms 101 (copy)",
  courseScheduleRevision([assessmentRow], [examRow]),
);

function primeSuccessPath() {
  courseFindById.mockResolvedValue(sourceCourse);
  membershipFindByComposite.mockResolvedValue({
    userId: teacherActor.userId,
    courseId: sourceCourse.id,
    role: "teacher",
    status: "active",
  });
  userFindById.mockResolvedValue({
    id: teacherActor.userId,
    username: teacherActor.username,
    email: teacherActor.email,
    name: teacherActor.displayName,
    platformRole: teacherActor.platformRole,
  });
  userUpdate.mockResolvedValue({
    id: teacherActor.userId,
    username: teacherActor.username,
    email: teacherActor.email,
    name: teacherActor.displayName,
    platformRole: teacherActor.platformRole,
  });
  courseCreate.mockResolvedValue({ id: "course_new", title: "Algorithms 101 (copy)" });
  membershipCreate.mockResolvedValue(undefined);
  assessmentListWithProblems.mockResolvedValue([assessmentRow]);
  assessmentCreate.mockResolvedValue({ id: "asm_new" });
  assessmentProblemCreate.mockResolvedValue(undefined);
  examListWithProblems.mockResolvedValue([examRow]);
  examCreate.mockResolvedValue({ id: "exam_new" });
  examProblemCreate.mockResolvedValue(undefined);
  problemFindMany.mockImplementation(({ id: { in: ids } }) =>
    ids.map((id: string) => ({
      authorId: teacherActor.userId,
      id,
      status: "published",
      visibility: "private",
    })),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  courseLockForUpdate.mockResolvedValue([]);
});

describe("copyCourse — happy path", () => {
  beforeEach(() => primeSuccessPath());

  it("creates a new course with the suffixed title and returns its id", async () => {
    const result = await copyCourse(teacherActor, sourceCourse.id, defaultTarget);

    expect(result).toEqual({ newCourseId: "course_new" });
    expect(courseCreate).toHaveBeenCalledTimes(1);
    const newCourse = courseCreate.mock.calls[0][0];
    expect(newCourse.title).toBe("Algorithms 101 (copy)");
    expect(newCourse.description).toBe(sourceCourse.description);
    expect(newCourse.archived).toBeUndefined();
    expect(newCourse.ownerId).toBe(teacherActor.userId);
    expect(courseLockForUpdate).toHaveBeenCalledWith(sourceCourse.id);
    expect(courseLockForUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      courseFindById.mock.invocationCallOrder[0],
    );
  });

  it("moves the term, deadlines and per-exam exception while preserving durations and unset due dates", async () => {
    await copyCourse(teacherActor, sourceCourse.id, {
      newTitle: "Next term",
      academicYear: 115,
      semester: 1,
      sourceStart: "2025-09-01",
      targetStart: "2025-09-08",
      adjustments: { "exam:exam_mid": -1 },
      scheduleRevision: courseScheduleRevision([assessmentRow], [examRow]),
    });
    expect(courseCreate).toHaveBeenCalledWith(
      expect.objectContaining({ academicYear: 115, semester: 1 }),
    );
    expect(assessmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        opensAt: new Date("2025-09-12T00:00:00Z"),
        dueAt: new Date("2025-09-19T00:00:00Z"),
        closesAt: new Date("2025-09-21T00:00:00Z"),
        status: "draft",
      }),
    );
    expect(examCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        startsAt: new Date("2025-10-21T09:00:00Z"),
        endsAt: new Date("2025-10-21T12:00:00Z"),
        dueAt: null,
        status: "draft",
      }),
    );
  });

  it("rejects a stale preview if a source deadline changed", async () => {
    await expect(
      copyCourse(teacherActor, sourceCourse.id, {
        newTitle: "Next term",
        academicYear: 115,
        semester: 1,
        sourceStart: "2025-09-01",
        targetStart: "2025-09-08",
        adjustments: {},
        scheduleRevision: courseScheduleRevision(
          [{ ...assessmentRow, dueAt: null }],
          [examRow],
        ),
      }),
    ).rejects.toThrow("source schedule changed");
    expect(assessmentCreate).not.toHaveBeenCalled();
  });

  it("invalidates the preview when the number of attached problems changes", () => {
    expect(courseScheduleRevision([assessmentRow], [examRow])).not.toBe(
      courseScheduleRevision([{ ...assessmentRow, problems: [] }], [examRow]),
    );
  });

  it("adds the actor as the sole teacher of the new course", async () => {
    await copyCourse(teacherActor, sourceCourse.id, defaultTarget);
    expect(membershipCreate).toHaveBeenCalledTimes(1);
    const m = membershipCreate.mock.calls[0][0];
    expect(m.courseId).toBe("course_new");
    expect(m.userId).toBe(teacherActor.userId);
    expect(m.role).toBe("teacher");
    expect(m.status).toBe("active");
  });

  it("clones each assessment with status reset to draft and full field carryover", async () => {
    await copyCourse(teacherActor, sourceCourse.id, defaultTarget);

    expect(assessmentCreate).toHaveBeenCalledTimes(1);
    const clone = assessmentCreate.mock.calls[0][0];
    expect(clone.courseId).toBe("course_new");
    expect(clone.status).toBe("draft");
    expect(clone.title).toBe(assessmentRow.title);
    expect(clone.summary).toBe(assessmentRow.summary);
    expect(clone.opensAt).toEqual(assessmentRow.opensAt);
    expect(clone.dueAt).toEqual(assessmentRow.dueAt);
    expect(clone.closesAt).toEqual(assessmentRow.closesAt);
    expect(clone.maxAttemptsPerDay).toBe(assessmentRow.maxAttemptsPerDay);
    expect(clone.allowedLanguages).toEqual(assessmentRow.allowedLanguages);
    expect(clone.adjustmentRules).toEqual(assessmentRow.adjustmentRules);
    expect(clone.createdByUserId).toBe(teacherActor.userId);
  });

  it("re-attaches each assessment problem with the same ordinal and points", async () => {
    await copyCourse(teacherActor, sourceCourse.id, defaultTarget);

    expect(assessmentProblemCreate).toHaveBeenCalledTimes(2);
    const calls = assessmentProblemCreate.mock.calls.map((c) => c[0]);
    expect(calls).toEqual([
      { assessmentId: "asm_new", ordinal: 1, points: 100, problemId: "prob_a" },
      { assessmentId: "asm_new", ordinal: 2, points: 200, problemId: "prob_b" },
    ]);
  });

  it("clones each exam with status reset to draft and proctoring fields preserved", async () => {
    await copyCourse(teacherActor, sourceCourse.id, defaultTarget);

    expect(examCreate).toHaveBeenCalledTimes(1);
    const clone = examCreate.mock.calls[0][0];
    expect(clone.courseId).toBe("course_new");
    expect(clone.status).toBe("draft");
    expect(clone.title).toBe(examRow.title);
    expect(clone.summary).toBe(examRow.summary);
    expect(clone.startsAt).toEqual(examRow.startsAt);
    expect(clone.endsAt).toEqual(examRow.endsAt);
    expect(clone.scoringMode).toBe(examRow.scoringMode);
    expect(clone.scoreboardMode).toBe(examRow.scoreboardMode);
    expect(clone.submitCooldownSec).toBe(examRow.submitCooldownSec);
    expect(clone.allowedLanguages).toEqual(examRow.allowedLanguages);
    expect(clone.pageLockEnabled).toBe(true);
    expect(clone.ipWhitelistEnabled).toBe(true);
    expect(clone.ipBindingEnabled).toBe(false);
    expect(clone.ipWhitelist).toEqual(["10.0.0.0/8"]);
    expect(clone.ipViolationMode).toBe("block");
    expect(clone.createdByUserId).toBe(teacherActor.userId);
  });

  it("re-attaches each exam problem with the same ordinal and points", async () => {
    await copyCourse(teacherActor, sourceCourse.id, defaultTarget);

    expect(examProblemCreate).toHaveBeenCalledTimes(1);
    const call = examProblemCreate.mock.calls[0][0];
    expect(call).toEqual({ examId: "exam_new", ordinal: 1, points: 150, problemId: "prob_c" });
  });

  it("allows platform admins regardless of course membership", async () => {
    primeSuccessPath();
    membershipFindByComposite.mockResolvedValue(null);
    userFindById.mockResolvedValue({
      id: adminActor.userId,
      username: adminActor.username,
      email: adminActor.email,
      name: adminActor.displayName,
      platformRole: adminActor.platformRole,
    });
    userUpdate.mockResolvedValue({
      id: adminActor.userId,
      username: adminActor.username,
      email: adminActor.email,
      name: adminActor.displayName,
      platformRole: adminActor.platformRole,
    });
    problemFindMany.mockImplementation(({ id: { in: ids } }) =>
      ids.map((id: string) => ({
        authorId: adminActor.userId,
        id,
        status: "published",
        visibility: "private",
      })),
    );

    const result = await copyCourse(adminActor, sourceCourse.id, defaultTarget);
    expect(result.newCourseId).toBe("course_new");
  });
});

describe("copyCourse — authorization", () => {
  it("throws NotFoundError when the source course does not exist", async () => {
    courseFindById.mockResolvedValue(null);
    await expect(copyCourse(teacherActor, "course_missing", defaultTarget)).rejects.toThrow(
      NotFoundError,
    );
    expect(courseCreate).not.toHaveBeenCalled();
  });

  it("throws ForbiddenError when the caller is a student (not a manager)", async () => {
    courseFindById.mockResolvedValue(sourceCourse);
    membershipFindByComposite.mockResolvedValue({
      userId: studentActor.userId,
      courseId: sourceCourse.id,
      role: "student",
      status: "active",
    });

    await expect(copyCourse(studentActor, sourceCourse.id, defaultTarget)).rejects.toThrow(
      ForbiddenError,
    );
    expect(courseCreate).not.toHaveBeenCalled();
  });

  it("throws ForbiddenError when the caller has no membership at all", async () => {
    courseFindById.mockResolvedValue(sourceCourse);
    membershipFindByComposite.mockResolvedValue(null);

    await expect(copyCourse(studentActor, sourceCourse.id, defaultTarget)).rejects.toThrow(
      ForbiddenError,
    );
    expect(courseCreate).not.toHaveBeenCalled();
  });

  it("throws ForbiddenError when the membership is removed (soft-deleted)", async () => {
    courseFindById.mockResolvedValue(sourceCourse);
    membershipFindByComposite.mockResolvedValue({
      userId: teacherActor.userId,
      courseId: sourceCourse.id,
      role: "teacher",
      status: "removed",
    });

    await expect(copyCourse(teacherActor, sourceCourse.id, defaultTarget)).rejects.toThrow(
      ForbiddenError,
    );
    expect(courseCreate).not.toHaveBeenCalled();
  });
});

describe("copyCourse — empty source course", () => {
  it("still creates a new course with membership when there are no assessments or exams", async () => {
    primeSuccessPath();
    assessmentListWithProblems.mockResolvedValue([]);
    examListWithProblems.mockResolvedValue([]);

    const result = await copyCourse(
      teacherActor,
      sourceCourse.id,
      rolloverTarget("Empty", courseScheduleRevision([], [])),
    );
    expect(result.newCourseId).toBe("course_new");
    expect(assessmentCreate).not.toHaveBeenCalled();
    expect(assessmentProblemCreate).not.toHaveBeenCalled();
    expect(examCreate).not.toHaveBeenCalled();
    expect(examProblemCreate).not.toHaveBeenCalled();
    expect(membershipCreate).toHaveBeenCalledTimes(1);
  });
});

describe("copyCourse sharing scope", () => {
  it("rejects another owner's private problem instead of reusing the source course authorization", async () => {
    primeSuccessPath();
    problemFindMany.mockImplementation(({ id: { in: ids } }) =>
      ids.map((id: string) => ({
        id,
        authorId: "other_owner",
        status: "published",
        visibility: "private",
      })),
    );
    await expect(copyCourse(teacherActor, sourceCourse.id, defaultTarget)).rejects.toThrow(
      /owner/,
    );
    expect(assessmentProblemCreate).not.toHaveBeenCalled();
    expect(examProblemCreate).not.toHaveBeenCalled();
  });
});
