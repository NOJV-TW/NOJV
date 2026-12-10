import { beforeEach, describe, expect, it, vi } from "vitest";
import { scoreOverrideCreateSchema } from "@nojv/core";

const {
  assessmentFindByIdWithCourseId,
  examFindById,
  examFindInfoById,
  assessmentFindInTx,
  examFindInTx,
  membershipFindInTx,
  gradingLock,
  findCourseStudent,
  courseMembershipFindByComposite,
  examProblemExists,
  assessmentProblemExists,
  findExamParticipation,
  overrideCreate,
  overrideUpdate,
  overrideDelete,
  overrideFindById,
  auditCreate,
  durableWorkEnqueue,
  courseLock,
  courseFindById,
  UnifiedParticipationVersionConflict,
} = vi.hoisted(() => ({
  assessmentFindByIdWithCourseId: vi.fn(),
  examFindById: vi.fn(),
  examFindInfoById: vi.fn(() => Promise.resolve({ scoringMode: "point_sum" })),
  assessmentFindInTx: vi.fn(),
  examFindInTx: vi.fn(),
  membershipFindInTx: vi.fn(),
  gradingLock: vi.fn(),
  findCourseStudent: vi.fn(),
  courseMembershipFindByComposite: vi.fn(),
  examProblemExists: vi.fn(() => Promise.resolve(true)),
  assessmentProblemExists: vi.fn(() => Promise.resolve(true)),
  findExamParticipation: vi.fn((): Promise<{ id: string } | null> =>
    Promise.resolve({ id: "p_2" }),
  ),
  overrideCreate: vi.fn(),
  overrideUpdate: vi.fn(),
  overrideDelete: vi.fn(),
  overrideFindById: vi.fn(),
  auditCreate: vi.fn(),
  durableWorkEnqueue: vi.fn(),
  courseLock: vi.fn(),
  courseFindById: vi.fn(),
  UnifiedParticipationVersionConflict: class extends Error {},
}));

vi.mock("@nojv/db", () => ({
  courseRepo: {
    findById: courseFindById,
    withTx: () => ({ lockForShare: courseLock, findById: courseFindById }),
  },
  assessmentRepo: {
    findByIdWithCourseId: assessmentFindByIdWithCourseId,
    withTx: () => ({ findById: assessmentFindInTx, lockForUpdate: vi.fn() }),
  },
  examRepo: {
    findById: examFindById,
    findInfoById: examFindInfoById,
    withTx: () => ({ findById: examFindInTx, lockForUpdate: vi.fn() }),
  },
  courseMembershipRepo: {
    findByComposite: courseMembershipFindByComposite,
    withTx: () => ({ findByComposite: membershipFindInTx }),
  },
  examProblemRepo: { withTx: () => ({ exists: examProblemExists }) },
  assessmentProblemRepo: { withTx: () => ({ findLink: assessmentProblemExists }) },
  participationRepo: {
    withTx: () => ({ findExamParticipation }),
    findExamParticipation,
    findContestForScoring: vi.fn(() => Promise.resolve(null)),
    findExamForScoring: vi.fn(() => Promise.resolve(null)),
    updateWithVersion: vi.fn(() => Promise.resolve(undefined)),
  },
  UnifiedParticipationVersionConflict,
  scoreOverrideRepo: {
    findCourseStudent,
    create: overrideCreate,
    update: overrideUpdate,
    delete: overrideDelete,
    findById: overrideFindById,
    findAllByContext: vi.fn(() => Promise.resolve([])),
  },
  submissionRepo: {
    findForContestScoring: vi.fn(() => Promise.resolve([])),
    findMany: vi.fn(() => Promise.resolve([])),
  },
  scoreOverrideAuditLogRepo: {
    create: auditCreate,
  },
  durableWorkRepo: { withTx: () => ({ enqueue: durableWorkEnqueue }) },
  problemRepo: {
    findScoringInputsByIds: vi.fn((ids: string[]) =>
      Promise.resolve(
        ids.map((id) => ({ id, type: "standard", testcaseSets: [{ weight: 100 }] })),
      ),
    ),
  },
  runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
    fn({ $queryRaw: gradingLock }),
}));

import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  scoreOverrideDomain,
  ValidationError,
} from "@nojv/application";

const {
  createOverride,
  updateOverride,
  deleteOverride,
  canSetScoreOverride,
  assertCanViewScoreOverrides,
  assertCanSetScoreOverride,
} = scoreOverrideDomain;

function actor(
  overrides: Partial<{
    userId: string;
    platformRole: "admin" | "teacher" | "student";
  }> = {},
) {
  return {
    userId: overrides.userId ?? "usr_actor",
    username: "actor",
    platformRole: overrides.platformRole ?? ("teacher" as const),
    displayName: "Actor",
    email: "actor@example.com",
  };
}

const baseInput = {
  courseMembershipId: "mem_student",
  problemId: "prob_1",
  context: { type: "assignment", assignmentId: "ca_hw1" } as const,
  overrideScore: 80,
  reason: "Manual adjustment after grading dispute.",
};

const contestInput = {
  userId: "usr_student",
  problemId: baseInput.problemId,
  overrideScore: baseInput.overrideScore,
  reason: baseInput.reason,
  context: { type: "contest", contestId: "c_1" } as const,
};

const CLOSED_AT = new Date("2020-01-01T00:00:00Z");
const OPEN_AT = new Date("2999-01-01T00:00:00Z");

beforeEach(() => {
  vi.resetAllMocks();
  assessmentFindInTx.mockImplementation(
    () => assessmentFindByIdWithCourseId() as Promise<unknown>,
  );
  examFindInTx.mockImplementation(async () => ({
    ...((await examFindById()) as Record<string, unknown>),
    ...(await examFindInfoById()),
  }));
  membershipFindInTx.mockImplementation(
    () => courseMembershipFindByComposite() as Promise<unknown>,
  );
  findCourseStudent.mockResolvedValue({
    id: "mem_student",
    userId: "usr_student",
    courseId: "crs_1",
    role: "student",
    status: "active",
  });
  assessmentProblemExists.mockResolvedValue(true);
  examProblemExists.mockResolvedValue(true);
  findExamParticipation.mockResolvedValue({ id: "p_2" });
  examFindInfoById.mockResolvedValue({ scoringMode: "point_sum" });
  examFindById.mockResolvedValue({ id: "e_1", courseId: "crs_1", endsAt: CLOSED_AT });
  courseFindById.mockResolvedValue({ id: "crs_1", archived: false });
});

describe("canSetScoreOverride", () => {
  it("admin is permitted on an open activity of an active course", async () => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: OPEN_AT,
    });
    expect(
      await canSetScoreOverride(actor({ platformRole: "admin" }), {
        type: "assignment",
        assignmentId: "ca_hw1",
      }),
    ).toBe(true);
    expect(
      await canSetScoreOverride(actor({ platformRole: "admin" }), {
        type: "exam",
        examId: "e_1",
      }),
    ).toBe(true);
  });

  it("nobody may set overrides in an archived course", async () => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_1",
      courseId: "crs_1",
      closesAt: CLOSED_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
    courseFindById.mockResolvedValue({ id: "crs_1", archived: true });

    for (const who of [actor({ platformRole: "admin" }), actor({ userId: "usr_t" })]) {
      expect(await canSetScoreOverride(who, { type: "assignment", assignmentId: "ca_1" })).toBe(
        false,
      );
      expect(await canSetScoreOverride(who, { type: "exam", examId: "e_1" })).toBe(false);
    }
  });

  it("assignment: only course teacher/TA allowed", async () => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_1",
      courseId: "crs_1",
      closesAt: CLOSED_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({
      role: "teacher",
      status: "active",
    });
    expect(
      await canSetScoreOverride(actor({ userId: "usr_t" }), {
        type: "assignment",
        assignmentId: "ca_1",
      }),
    ).toBe(true);

    courseMembershipFindByComposite.mockResolvedValue({ role: "student", status: "active" });
    expect(
      await canSetScoreOverride(actor({ userId: "usr_s" }), {
        type: "assignment",
        assignmentId: "ca_1",
      }),
    ).toBe(false);

    courseMembershipFindByComposite.mockResolvedValue({ role: "ta", status: "active" });
    expect(
      await canSetScoreOverride(actor({ userId: "usr_ta" }), {
        type: "assignment",
        assignmentId: "ca_1",
      }),
    ).toBe(true);
  });

  it("exam: only course teacher/TA allowed", async () => {
    examFindById.mockResolvedValue({ id: "e_1", courseId: "crs_1", endsAt: CLOSED_AT });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
    expect(
      await canSetScoreOverride(actor({ userId: "usr_t" }), { type: "exam", examId: "e_1" }),
    ).toBe(true);

    courseMembershipFindByComposite.mockResolvedValue(null);
    expect(
      await canSetScoreOverride(actor({ userId: "usr_other", platformRole: "teacher" }), {
        type: "exam",
        examId: "e_1",
      }),
    ).toBe(false);
  });
});

describe("canSetScoreOverride — close gate", () => {
  beforeEach(() => {
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
  });

  it.each([
    ["assignment", { type: "assignment", assignmentId: "ca_1" } as const],
    ["exam", { type: "exam", examId: "e_1" } as const],
  ])("matches the write gate on an open %s", async (_label, context) => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_1",
      courseId: "crs_1",
      closesAt: OPEN_AT,
    });
    examFindById.mockResolvedValue({ id: "e_1", courseId: "crs_1", endsAt: OPEN_AT });

    expect(await canSetScoreOverride(actor({ userId: "usr_t" }), context)).toBe(false);
    await expect(
      assertCanSetScoreOverride(actor({ userId: "usr_t" }), context),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await canSetScoreOverride(actor({ platformRole: "admin" }), context)).toBe(true);
    await expect(
      assertCanViewScoreOverrides(actor({ userId: "usr_t" }), context),
    ).resolves.toBeUndefined();
  });
});

describe("read vs write authorization split", () => {
  beforeEach(() => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: OPEN_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
  });

  const openContext = { type: "assignment", assignmentId: "ca_hw1" } as const;

  it("assertCanViewScoreOverrides does not gate on close — staff GET on an OPEN context succeeds", async () => {
    await expect(
      assertCanViewScoreOverrides(actor({ userId: "usr_t" }), openContext),
    ).resolves.toBeUndefined();
  });

  it("assertCanSetScoreOverride still rejects staff on the same OPEN context with ConflictError", async () => {
    await expect(
      assertCanSetScoreOverride(actor({ userId: "usr_t" }), openContext),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("assertCanViewScoreOverrides still rejects non-staff with ForbiddenError", async () => {
    courseMembershipFindByComposite.mockResolvedValue({ role: "student", status: "active" });
    await expect(
      assertCanViewScoreOverrides(
        actor({ userId: "usr_s", platformRole: "student" }),
        openContext,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("createOverride", () => {
  beforeEach(() => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: CLOSED_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
    overrideCreate.mockResolvedValue({ id: "ov_1" });
    auditCreate.mockResolvedValue({ id: "audit-1" });
  });

  it("writes both the override and the audit row", async () => {
    await createOverride(actor({ userId: "usr_t" }), baseInput);

    expect(overrideCreate).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);

    const auditCall = auditCreate.mock.calls[0]?.[1] as {
      action: string;
      oldScore: number | null;
      newScore: number | null;
      oldReason: string | null;
      newReason: string | null;
      overrideId: string | null;
    };
    expect(auditCall.action).toBe("create");
    expect(auditCall.oldScore).toBeNull();
    expect(auditCall.newScore).toBe(80);
    expect(auditCall.oldReason).toBeNull();
    expect(auditCall.newReason).toBe(baseInput.reason);
    expect(auditCall.overrideId).toBe("ov_1");
  });

  it("rejects an empty reason", async () => {
    await expect(
      createOverride(actor({ userId: "usr_t" }), { ...baseInput, reason: "   " }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("rejects a reason over 500 characters", async () => {
    await expect(
      createOverride(actor({ userId: "usr_t" }), { ...baseInput, reason: "x".repeat(501) }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects a negative score", async () => {
    await expect(
      createOverride(actor({ userId: "usr_t" }), { ...baseInput, overrideScore: -1 }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects a non-integer score", async () => {
    await expect(
      createOverride(actor({ userId: "usr_t" }), { ...baseInput, overrideScore: 1.5 }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects contest overrides entirely, even for admins", async () => {
    await expect(
      createOverride(
        actor({ userId: "usr_admin", platformRole: "admin" }),
        contestInput as unknown as Parameters<typeof createOverride>[1],
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(overrideCreate).not.toHaveBeenCalled();
    expect(durableWorkEnqueue).not.toHaveBeenCalled();
  });

  it("rejects an override on an ICPC (problem_count) exam with ValidationError", async () => {
    examFindInfoById.mockResolvedValue({ scoringMode: "problem_count" });
    await expect(
      createOverride(actor({ userId: "usr_admin", platformRole: "admin" }), {
        ...baseInput,
        context: { type: "exam", examId: "e_1" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("denies non-staff non-admin callers", async () => {
    courseMembershipFindByComposite.mockResolvedValue({ role: "student", status: "active" });
    await expect(
      createOverride(actor({ userId: "usr_stu", platformRole: "student" }), baseInput),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("blocks staff while the context is still open", async () => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: OPEN_AT,
    });
    await expect(createOverride(actor({ userId: "usr_t" }), baseInput)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("allows an admin to override even while the context is open", async () => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: OPEN_AT,
    });
    await createOverride(actor({ userId: "usr_admin", platformRole: "admin" }), baseInput);
    expect(overrideCreate).toHaveBeenCalledTimes(1);
  });

  it("Phase 5.10: rejects when problem is not part of the assignment context", async () => {
    assessmentProblemExists.mockResolvedValue(false);
    await expect(createOverride(actor({ userId: "usr_t" }), baseInput)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("Phase 5.10: rejects when userId is not enrolled in the assignment course", async () => {
    findCourseStudent.mockResolvedValue(null);
    await expect(createOverride(actor({ userId: "usr_t" }), baseInput)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("Phase 5.10: rejects when problem is not part of the exam context", async () => {
    examFindInfoById.mockResolvedValue({ scoringMode: "point_sum" });
    examProblemExists.mockResolvedValue(false);
    await expect(
      createOverride(actor({ userId: "usr_admin", platformRole: "admin" }), {
        ...baseInput,
        context: { type: "exam", examId: "e_1" },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("allows an enrolled exam student without participation and skips convergence", async () => {
    findExamParticipation.mockResolvedValue(null);
    await createOverride(actor({ userId: "usr_t" }), {
      ...baseInput,
      context: { type: "exam", examId: "e_1" },
    });
    expect(overrideCreate).toHaveBeenCalled();
    expect(durableWorkEnqueue).not.toHaveBeenCalled();
  });
});

describe("updateOverride", () => {
  beforeEach(() => {
    overrideFindById.mockResolvedValue({
      id: "ov_1",
      courseMembershipId: "mem_student",
      problemId: "prob_1",
      assessmentId: "ca_hw1",
      examId: null,
      overrideScore: 80,
      reason: "Old reason",
    });
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: CLOSED_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
    overrideUpdate.mockResolvedValue({
      id: "ov_1",
      overrideScore: 95,
      reason: "New reason",
    });
    auditCreate.mockResolvedValue({ id: "audit-1" });
  });

  it("writes an audit row with before/after values", async () => {
    await updateOverride(actor({ userId: "usr_t" }), "ov_1", {
      overrideScore: 95,
      reason: "New reason",
    });

    expect(overrideUpdate).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);

    const auditCall = auditCreate.mock.calls[0]?.[1] as {
      action: string;
      oldScore: number | null;
      newScore: number | null;
      oldReason: string | null;
      newReason: string | null;
      overrideId: string | null;
    };
    expect(auditCall.action).toBe("update");
    expect(auditCall.oldScore).toBe(80);
    expect(auditCall.newScore).toBe(95);
    expect(auditCall.oldReason).toBe("Old reason");
    expect(auditCall.newReason).toBe("New reason");
    expect(auditCall.overrideId).toBe("ov_1");
  });

  it("throws NotFoundError when the override is missing", async () => {
    overrideFindById.mockResolvedValue(null);
    await expect(
      updateOverride(actor({ userId: "usr_t" }), "ov_missing", { overrideScore: 50 }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("deleteOverride", () => {
  beforeEach(() => {
    overrideFindById.mockResolvedValue({
      id: "ov_1",
      courseMembershipId: "mem_student",
      problemId: "prob_1",
      assessmentId: "ca_hw1",
      examId: null,
      overrideScore: 80,
      reason: "Old reason",
    });
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: CLOSED_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
    overrideDelete.mockResolvedValue(undefined);
    auditCreate.mockResolvedValue({ id: "audit-1" });
  });

  it("writes audit with action=delete and overrideId=null", async () => {
    await deleteOverride(actor({ userId: "usr_t" }), "ov_1");

    expect(overrideDelete).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);

    const auditCall = auditCreate.mock.calls[0]?.[1] as {
      action: string;
      overrideId: string | null;
      oldScore: number | null;
      newScore: number | null;
      oldReason: string | null;
      newReason: string | null;
    };
    expect(auditCall.action).toBe("delete");
    expect(auditCall.overrideId).toBeNull();
    expect(auditCall.oldScore).toBe(80);
    expect(auditCall.newScore).toBeNull();
    expect(auditCall.oldReason).toBe("Old reason");
    expect(auditCall.newReason).toBeNull();
  });

  it("throws NotFoundError when the override is missing", async () => {
    overrideFindById.mockResolvedValue(null);
    await expect(
      deleteOverride(actor({ userId: "usr_t" }), "ov_missing"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("archived course", () => {
  beforeEach(() => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: CLOSED_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
    overrideFindById.mockResolvedValue({
      id: "ov_1",
      courseMembershipId: "mem_student",
      problemId: "prob_1",
      assessmentId: "ca_hw1",
      examId: null,
      overrideScore: 80,
      reason: "Old reason",
    });
    courseFindById.mockResolvedValue({ id: "crs_1", archived: true });
  });

  it.each([
    ["create", () => createOverride(actor({ userId: "usr_t" }), baseInput)],
    ["update", () => updateOverride(actor({ userId: "usr_t" }), "ov_1", { overrideScore: 90 })],
    ["delete", () => deleteOverride(actor({ userId: "usr_t" }), "ov_1")],
    ["admin create", () => createOverride(actor({ platformRole: "admin" }), baseInput)],
  ])("rejects %s inside the course lock", async (_label, mutate) => {
    await expect(mutate()).rejects.toMatchObject({
      name: "ValidationError",
      message: "Archived courses are read-only.",
    });
    expect(courseLock).toHaveBeenCalledWith("crs_1");
    expect(overrideCreate).not.toHaveBeenCalled();
    expect(overrideUpdate).not.toHaveBeenCalled();
    expect(overrideDelete).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });
});

describe("course roster grading", () => {
  beforeEach(() => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: CLOSED_AT,
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "teacher", status: "active" });
    overrideCreate.mockResolvedValue({ id: "ov_pending" });
    auditCreate.mockResolvedValue({ id: "audit-pending" });
  });

  it.each([
    { type: "assignment", assignmentId: "ca_hw1" } as const,
    { type: "exam", examId: "e_1" } as const,
  ])("grades pending students in $type without a participant or fake user", async (context) => {
    findCourseStudent.mockResolvedValue({ id: "mem_student", userId: null });
    await createOverride(actor({ userId: "usr_t" }), { ...baseInput, context });
    expect(courseLock).toHaveBeenCalledWith("crs_1");
    expect(courseLock.mock.invocationCallOrder[0]).toBeLessThan(
      findCourseStudent.mock.invocationCallOrder[0],
    );
    expect(overrideCreate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        courseMembershipId: "mem_student",
        overrideScore: 80,
      }),
    );
    expect(auditCreate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        studentUserId: null,
        courseMembershipId: "mem_student",
        sourceMembershipId: "mem_student",
      }),
    );
    expect(findExamParticipation).not.toHaveBeenCalled();
    expect(durableWorkEnqueue).not.toHaveBeenCalled();
  });

  it("converges an exam using the linked account id", async () => {
    await createOverride(actor({ userId: "usr_t" }), {
      ...baseInput,
      context: { type: "exam", examId: "e_1" },
    });
    expect(findExamParticipation).toHaveBeenCalledWith("e_1", "usr_student");
    expect(durableWorkEnqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: { context: { type: "exam", examId: "e_1" }, userId: "usr_student" },
      }),
    );
  });

  it("rechecks a merged override's effective membership after locking", async () => {
    const existing = {
      id: "ov_1",
      courseMembershipId: "mem_old",
      problemId: "prob_1",
      examId: "e_1",
      assessmentId: null,
      overrideScore: 80,
      reason: "old",
    };
    overrideFindById
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, courseMembershipId: "mem_student" });
    overrideUpdate.mockResolvedValue({ ...existing, overrideScore: 90, reason: "old" });
    await updateOverride(actor({ userId: "usr_t" }), "ov_1", { overrideScore: 90 });
    expect(findCourseStudent).toHaveBeenCalledWith(expect.anything(), "crs_1", "mem_student");
    expect(auditCreate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        courseMembershipId: "mem_student",
        sourceMembershipId: "mem_student",
        oldScore: 80,
        newScore: 90,
      }),
    );
  });

  it.each(["update", "delete"])("rejects %s after enrollment is removed", async (operation) => {
    overrideFindById.mockResolvedValue({
      id: "ov_1",
      courseMembershipId: "mem_student",
      problemId: "prob_1",
      assessmentId: "ca_hw1",
      examId: null,
      overrideScore: 80,
      reason: "old",
    });
    findCourseStudent.mockResolvedValue(null);
    await expect(
      operation === "update"
        ? updateOverride(actor({ userId: "usr_t" }), "ov_1", { overrideScore: 90 })
        : deleteOverride(actor({ userId: "usr_t" }), "ov_1"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(overrideUpdate).not.toHaveBeenCalled();
    expect(overrideDelete).not.toHaveBeenCalled();
  });

  it("rechecks staff authorization inside the locked transaction", async () => {
    membershipFindInTx.mockResolvedValue({ role: "student", status: "active" });
    await expect(createOverride(actor({ userId: "usr_t" }), baseInput)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("rechecks the close gate if the assignment is reopened before locking", async () => {
    assessmentFindInTx.mockResolvedValue({
      id: "ca_hw1",
      courseId: "crs_1",
      closesAt: OPEN_AT,
    });
    await expect(createOverride(actor({ userId: "usr_t" }), baseInput)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("refuses a context whose course changed while acquiring the lock", async () => {
    assessmentFindInTx
      .mockResolvedValueOnce({ id: "ca_hw1", courseId: "crs_1", closesAt: CLOSED_AT })
      .mockResolvedValueOnce({ id: "ca_hw1", courseId: "crs_other", closesAt: CLOSED_AT });
    await expect(createOverride(actor({ userId: "usr_t" }), baseInput)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("checks the exam's current transactional scoring mode", async () => {
    examFindInTx.mockResolvedValue({
      id: "e_1",
      courseId: "crs_1",
      endsAt: CLOSED_AT,
      scoringMode: "problem_count",
    });
    await expect(
      createOverride(actor({ userId: "usr_t" }), {
        ...baseInput,
        context: { type: "exam", examId: "e_1" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("rejects mismatched, mixed, and missing API subjects", () => {
    expect(
      scoreOverrideCreateSchema.safeParse({ ...baseInput, userId: "usr_student" }).success,
    ).toBe(false);
    expect(
      scoreOverrideCreateSchema.safeParse({
        ...contestInput,
        courseMembershipId: "mem_student",
      }).success,
    ).toBe(false);
    expect(
      scoreOverrideCreateSchema.safeParse({ ...contestInput, context: baseInput.context })
        .success,
    ).toBe(false);
    expect(
      scoreOverrideCreateSchema.safeParse({ ...baseInput, context: contestInput.context })
        .success,
    ).toBe(false);
    expect(
      scoreOverrideCreateSchema.safeParse({ ...baseInput, courseMembershipId: undefined })
        .success,
    ).toBe(false);
  });
});
