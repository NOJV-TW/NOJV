import { beforeEach, describe, expect, it, vi } from "vitest";

const { findScoringInputsByIds, overrideCreate, overrideUpdate, overrideFindById } = vi.hoisted(
  () => ({
    findScoringInputsByIds: vi.fn(),
    overrideCreate: vi.fn(),
    overrideUpdate: vi.fn(),
    overrideFindById: vi.fn(),
  }),
);

vi.mock("@nojv/db", () => ({
  problemRepo: { findScoringInputsByIds },
  testcaseSetRepo: {},
  examRepo: {},
  participationRepo: {},
  durableWorkRepo: {},
  scoreOverrideRepo: {
    create: overrideCreate,
    update: overrideUpdate,
    findById: overrideFindById,
  },
  scoreOverrideAuditLogRepo: { create: vi.fn().mockResolvedValue({ id: "audit_1" }) },
  runTransaction: <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn({}),
}));

vi.mock("../../../packages/application/src/score-override/permissions", () => ({
  assertCanSetScoreOverride: vi.fn(),
}));

vi.mock("../../../packages/application/src/scoring/course-grading", () => ({
  lockCourseGradingContext: vi.fn().mockResolvedValue("course_1"),
  assertCourseGradingSubject: vi.fn().mockResolvedValue({ userId: "usr_student" }),
}));

import {
  createOverride,
  updateOverride,
} from "../../../packages/application/src/score-override/mutations";

const actor = {
  userId: "usr_teacher",
  username: "teacher",
  displayName: "Teacher",
  email: "teacher@example.com",
  platformRole: "teacher" as const,
  isSuperAdmin: false,
};

const input = {
  problemId: "prob_1",
  reason: "regrade",
  context: { type: "assignment" as const, assignmentId: "asg_1" },
  courseMembershipId: "cm_1",
};

const existing = {
  id: "ovr_1",
  courseMembershipId: "cm_1",
  problemId: "prob_1",
  assessmentId: "asg_1",
  examId: null,
  overrideScore: 1,
  reason: "regrade",
};

beforeEach(() => {
  vi.clearAllMocks();
  findScoringInputsByIds.mockResolvedValue([
    { id: "prob_1", type: "standard", testcaseSets: [{ weight: 1 }], advancedConfig: null },
  ]);
  overrideCreate.mockResolvedValue(existing);
  overrideUpdate.mockResolvedValue(existing);
  overrideFindById.mockResolvedValue(existing);
});

describe("score override bounds", () => {
  it("rejects a created score above the problem's raw maximum and names it", async () => {
    await expect(createOverride(actor, { ...input, overrideScore: 30 })).rejects.toThrow(
      "Score must be an integer between 0 and 1 (the problem's raw maximum).",
    );
    expect(overrideCreate).not.toHaveBeenCalled();
  });

  it("accepts a created score equal to the raw maximum", async () => {
    await createOverride(actor, { ...input, overrideScore: 1 });
    expect(overrideCreate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ overrideScore: 1 }),
    );
  });

  it("rejects an updated score outside 0..raw maximum", async () => {
    await expect(updateOverride(actor, "ovr_1", { overrideScore: 2 })).rejects.toThrow(
      "between 0 and 1",
    );
    await expect(updateOverride(actor, "ovr_1", { overrideScore: -1 })).rejects.toThrow(
      "between 0 and 1",
    );
    expect(overrideUpdate).not.toHaveBeenCalled();
  });

  it("accepts an update that only changes the reason", async () => {
    await updateOverride(actor, "ovr_1", { reason: "typo" });
    expect(findScoringInputsByIds).not.toHaveBeenCalled();
    expect(overrideUpdate).toHaveBeenCalled();
  });
});
