import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  contestFindById,
  examFindById,
  assessmentFindByIdWithCourseId,
  courseMembershipFindByComposite,
  contestListParticipantUserIds,
  examListParticipantUserIds,
  clarificationListForContext,
  clarificationFindById,
} = vi.hoisted(() => ({
  contestFindById: vi.fn(),
  examFindById: vi.fn(),
  assessmentFindByIdWithCourseId: vi.fn(),
  courseMembershipFindByComposite: vi.fn(),
  contestListParticipantUserIds: vi.fn(),
  examListParticipantUserIds: vi.fn(),
  clarificationListForContext: vi.fn(),
  clarificationFindById: vi.fn(),
}));

vi.mock("@nojv/db", () => ({
  contestRepo: { findById: contestFindById },
  examRepo: { findById: examFindById },
  assessmentRepo: { findByIdWithCourseId: assessmentFindByIdWithCourseId },
  courseMembershipRepo: { findByComposite: courseMembershipFindByComposite },
  participationRepo: {
    listContestParticipantUserIds: contestListParticipantUserIds,
    listExamParticipantUserIds: examListParticipantUserIds,
  },
  clarificationRepo: {
    listForContext: clarificationListForContext,
    findById: clarificationFindById,
  },
}));

import { ForbiddenError, NotFoundError } from "../../../packages/application/src/shared/errors";
import {
  getForViewer,
  listForViewer,
} from "../../../packages/application/src/clarification/queries";

function actor(
  overrides: Partial<{ userId: string; platformRole: "admin" | "teacher" | "student" }> = {},
) {
  return {
    userId: overrides.userId ?? "usr_actor",
    username: "actor",
    platformRole: overrides.platformRole ?? ("student" as const),
    displayName: "Actor",
    email: "actor@example.com",
  };
}

const contestCtx = (id = "ctst_1") => ({ type: "contest" as const, contestId: id });

const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
const future = new Date(Date.now() + 24 * 60 * 60 * 1000);

const sampleRow = {
  id: "clr_1",
  contextType: "contest",
  contextId: "ctst_1",
  problemId: null,
  questionText: "Is the input 1-indexed?",
  answerText: "Yes.",
  state: "answered",
  isPublic: true,
  askedByUserId: "usr_asker",
  askedBy: { id: "usr_asker", username: "asker", name: "Asker" },
  answeredBy: { id: "usr_organizer", username: "org", name: "Organizer" },
  createdAt: past,
  updatedAt: past,
};

beforeEach(() => {
  vi.clearAllMocks();
  contestFindById.mockResolvedValue({
    id: "ctst_1",
    createdByUserId: "usr_organizer",
    startsAt: past,
    endsAt: future,
  });
  clarificationListForContext.mockResolvedValue([sampleRow]);
});

describe("listForViewer — access gate", () => {
  it("rejects a non-participant, non-staff viewer without reading the board", async () => {
    contestListParticipantUserIds.mockResolvedValue(["usr_other"]);
    await expect(
      listForViewer(actor({ userId: "usr_stranger" }), contestCtx()),
    ).rejects.toThrow(/not permitted/i);
    expect(clarificationListForContext).not.toHaveBeenCalled();
  });

  it("allows a participant and masks the asker identity", async () => {
    contestListParticipantUserIds.mockResolvedValue(["usr_student"]);
    const items = await listForViewer(actor({ userId: "usr_student" }), contestCtx());
    expect(items).toHaveLength(1);
    expect(items[0]?.askedBy).toBeNull();
    expect(items[0]?.askedByUserId).toBeNull();
    expect(items[0]?.questionText).toBe("Is the input 1-indexed?");
  });

  it("rejects an active student reading a draft assignment's board", async () => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_1",
      courseId: "crs_1",
      status: "draft",
    });
    courseMembershipFindByComposite.mockResolvedValue({ role: "student", status: "active" });
    await expect(
      listForViewer(actor({ userId: "usr_student" }), {
        type: "assignment",
        assignmentId: "ca_1",
      }),
    ).rejects.toThrow(/not permitted/i);
    expect(clarificationListForContext).not.toHaveBeenCalled();
  });

  it("rejects an exam participant whose membership was removed", async () => {
    examFindById.mockResolvedValue({ id: "exm_1", courseId: "crs_1" });
    examListParticipantUserIds.mockResolvedValue(["usr_student"]);
    courseMembershipFindByComposite.mockResolvedValue({ role: "student", status: "removed" });
    await expect(
      listForViewer(actor({ userId: "usr_student" }), { type: "exam", examId: "exm_1" }),
    ).rejects.toThrow(new ForbiddenError("You are not a member of this course."));
    expect(clarificationListForContext).not.toHaveBeenCalled();
  });

  it("allows the organizer (staff) and reveals the asker identity", async () => {
    const items = await listForViewer(actor({ userId: "usr_organizer" }), contestCtx());
    expect(items).toHaveLength(1);
    expect(items[0]?.askedBy).toEqual({ id: "usr_asker", username: "asker", name: "Asker" });
    expect(items[0]?.askedByUserId).toBe("usr_asker");
  });
});

describe("course-scoped clarifications — WEB-10", () => {
  const examRow = {
    ...sampleRow,
    contextType: "exam",
    contextId: "exm_1",
    isPublic: false,
    askedByUserId: "usr_asker",
  };

  it("tells a non-member of the course they are not a member when listing", async () => {
    assessmentFindByIdWithCourseId.mockResolvedValue({
      id: "ca_1",
      courseId: "crs_1",
      status: "draft",
    });
    courseMembershipFindByComposite.mockResolvedValue(null);
    await expect(
      listForViewer(actor({ userId: "usr_stranger" }), {
        type: "assignment",
        assignmentId: "ca_1",
      }),
    ).rejects.toThrow(new ForbiddenError("You are not a member of this course."));
    expect(clarificationListForContext).not.toHaveBeenCalled();
  });

  it("answers 404 for a missing exam", async () => {
    examFindById.mockResolvedValue(null);
    await expect(
      listForViewer(actor({ userId: "usr_student" }), { type: "exam", examId: "exm_gone" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("answers 403 to a non-member reading one clarification", async () => {
    clarificationFindById.mockResolvedValue(examRow);
    examFindById.mockResolvedValue({ id: "exm_1", courseId: "crs_1" });
    courseMembershipFindByComposite.mockResolvedValue(null);
    await expect(getForViewer(actor({ userId: "usr_stranger" }), "clr_1")).rejects.toThrow(
      new ForbiddenError("You are not a member of this course."),
    );
  });

  it("answers 404 to a member who cannot see another student's private question", async () => {
    clarificationFindById.mockResolvedValue(examRow);
    examFindById.mockResolvedValue({ id: "exm_1", courseId: "crs_1" });
    courseMembershipFindByComposite.mockResolvedValue({ role: "student", status: "active" });
    examListParticipantUserIds.mockResolvedValue(["usr_student"]);
    await expect(
      getForViewer(actor({ userId: "usr_student" }), "clr_1"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
