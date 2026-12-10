import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findAssessment: vi.fn(),
  findExam: vi.fn(),
  findCourse: vi.fn(),
  listRecent: vi.fn(),
}));

vi.mock("@nojv/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nojv/db")>()),
  assessmentRepo: { findByIdWithCourseId: mocks.findAssessment },
  examRepo: { findById: mocks.findExam },
  courseRepo: { findByIdWithUserMembership: mocks.findCourse },
  submissionRepo: { listRecentForContext: mocks.listRecent },
}));

import { ForbiddenError, NotFoundError } from "../../../packages/application/src/shared/errors";
import { listRecentContextSubmissions } from "../../../packages/application/src/submission/history";

const actor = {
  userId: "usr_1",
  username: "user",
  platformRole: "student" as const,
  displayName: "User",
  email: "user@example.com",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findAssessment.mockResolvedValue({ id: "asm_1", courseId: "crs_1" });
  mocks.findExam.mockResolvedValue({ id: "exm_1", courseId: "crs_1" });
  mocks.listRecent.mockResolvedValue([]);
});

describe("context submissions access (WEB-10)", () => {
  it.each(["assignment", "exam"] as const)(
    "tells a non-member of the %s's course they are not a member",
    async (type) => {
      mocks.findCourse.mockResolvedValue({ id: "crs_1", memberships: [] });
      await expect(
        listRecentContextSubmissions({ actor, context: { type, id: "x" } }),
      ).rejects.toThrow(new ForbiddenError("You are not a member of this course."));
      expect(mocks.listRecent).not.toHaveBeenCalled();
    },
  );

  it("keeps the staff-only 403 for a course student", async () => {
    mocks.findCourse.mockResolvedValue({
      id: "crs_1",
      memberships: [{ role: "student", status: "active" }],
    });
    await expect(
      listRecentContextSubmissions({ actor, context: { type: "assignment", id: "asm_1" } }),
    ).rejects.toThrow(new ForbiddenError("Not authorized to view context submissions."));
  });

  it("answers 404 for a missing assignment", async () => {
    mocks.findAssessment.mockResolvedValue(null);
    await expect(
      listRecentContextSubmissions({ actor, context: { type: "assignment", id: "gone" } }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lets course staff read the feed", async () => {
    mocks.findCourse.mockResolvedValue({
      id: "crs_1",
      memberships: [{ role: "ta", status: "active" }],
    });
    await expect(
      listRecentContextSubmissions({ actor, context: { type: "exam", id: "exm_1" } }),
    ).resolves.toEqual([]);
  });
});
