import { describe, expect, it } from "vitest";
import type { RequestEvent } from "@sveltejs/kit";

import {
  clarificationDomain,
  codeDraftDomain,
  ForbiddenError,
  NotFoundError,
  plagiarismDomain,
  submissionDomain,
} from "@nojv/application";

import { load as loadPlagiarismPair } from "../../../apps/web/src/routes/(app)/plagiarism/pairs/[pairId]/+page.server";

import {
  createTestCourse,
  createTestExam,
  createTestProblem,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";

const notMember = new ForbiddenError("You are not a member of this course.");

function pairPageFor(user: Awaited<ReturnType<typeof createTestUser>>, pairId: string) {
  const url = new URL(`/plagiarism/pairs/${pairId}`, "http://localhost");
  return loadPlagiarismPair({
    url,
    request: new Request(url),
    params: { pairId },
    getClientAddress: () => "127.0.0.1",
    locals: {
      sessionUser: user,
      adminAccessActive: false,
      apiTokenActor: null,
      examGate: null,
    },
  } as unknown as RequestEvent as Parameters<typeof loadPlagiarismPair>[0]);
}

function actorOf(user: Awaited<ReturnType<typeof createTestUser>>) {
  return {
    userId: user.id,
    username: user.username ?? user.id,
    displayName: user.name,
    email: user.email,
    platformRole: user.platformRole,
  };
}

async function courseFixture() {
  const teacher = await createTestUser({ platformRole: "teacher" });
  const student = await createTestUser({ platformRole: "student" });
  const outsider = await createTestUser({ platformRole: "teacher" });
  const course = await createTestCourse({ ownerId: teacher.id });
  await testPrisma.courseMembership.createMany({
    data: [
      { courseId: course.id, userId: teacher.id, role: "teacher", status: "active" },
      { courseId: course.id, userId: student.id, role: "student", status: "active" },
    ],
  });
  const problem = await createTestProblem({ authorId: teacher.id });
  const assignmentFor = (status: "draft" | "published") =>
    testPrisma.assessment.create({
      data: {
        courseId: course.id,
        createdByUserId: teacher.id,
        title: `HW ${status}`,
        summary: "",
        status,
        opensAt: new Date(Date.now() - 3_600_000),
        closesAt: new Date(Date.now() + 3_600_000),
        problems: { create: { problemId: problem.id, ordinal: 1, points: 100 } },
      },
    });
  const published = await assignmentFor("published");
  const draft = await assignmentFor("draft");
  const exam = await createTestExam({
    courseId: course.id,
    startsAt: new Date(Date.now() - 3_600_000),
    endsAt: new Date(Date.now() + 3_600_000),
  });
  const draftExam = await createTestExam({ courseId: course.id, status: "draft" });
  return {
    course,
    problem,
    users: { teacher, student, outsider },
    published,
    draft,
    exam,
    draftExam,
    teacher: actorOf(teacher),
    student: actorOf(student),
    outsider: actorOf(outsider),
  };
}

describe("course-scoped resources answer 403 to non-members (WEB-10)", () => {
  it("code drafts: 403 to non-members, 404 to members for drafts and to anyone for missing", async () => {
    const f = await courseFixture();
    const scopeFor = (assessmentId: string) => ({
      context: { type: "assignment" as const, courseId: f.course.id, assessmentId },
      problemId: f.problem.id,
    });

    for (const id of [f.published.id, f.draft.id]) {
      await expect(
        codeDraftDomain.listCodeDrafts(f.outsider, scopeFor(id), "127.0.0.1"),
      ).rejects.toThrow(notMember);
    }
    await expect(
      codeDraftDomain.listCodeDrafts(f.student, scopeFor(f.draft.id), "127.0.0.1"),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      codeDraftDomain.listCodeDrafts(f.outsider, scopeFor("missing"), "127.0.0.1"),
    ).rejects.toBeInstanceOf(NotFoundError);

    for (const examId of [f.exam.id, f.draftExam.id]) {
      await expect(
        codeDraftDomain.saveCodeDraft(
          f.outsider,
          {
            context: { type: "exam", examId },
            problemId: f.problem.id,
            language: "c",
            sourceCode: "x",
          },
          "127.0.0.1",
        ),
      ).rejects.toThrow(notMember);
    }
    await expect(
      codeDraftDomain.listCodeDrafts(
        f.student,
        { context: { type: "exam", examId: f.draftExam.id }, problemId: f.problem.id },
        "127.0.0.1",
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      codeDraftDomain.listCodeDrafts(
        f.outsider,
        { context: { type: "exam", examId: "missing" }, problemId: f.problem.id },
        "127.0.0.1",
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("clarifications: 403 to non-members for list, ask and get; 404 to members for hidden ones", async () => {
    const f = await courseFixture();
    const context = { type: "assignment" as const, assignmentId: f.published.id };

    const asked = await clarificationDomain.ask(f.student, {
      context,
      questionText: "Is the input sorted?",
    });

    await expect(clarificationDomain.listForViewer(f.outsider, context)).rejects.toThrow(
      notMember,
    );
    await expect(
      clarificationDomain.listForViewer(f.outsider, {
        type: "exam",
        examId: f.draftExam.id,
      }),
    ).rejects.toThrow(notMember);
    await expect(
      clarificationDomain.ask(f.outsider, { context, questionText: "Is the input sorted?" }),
    ).rejects.toThrow(notMember);
    await expect(clarificationDomain.getForViewer(f.outsider, asked.id)).rejects.toThrow(
      notMember,
    );
    await expect(
      clarificationDomain.listForViewer(f.outsider, { type: "exam", examId: "missing" }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const classmate = await createTestUser({ platformRole: "student" });
    await testPrisma.courseMembership.create({
      data: { courseId: f.course.id, userId: classmate.id, role: "student", status: "active" },
    });
    await expect(
      clarificationDomain.getForViewer(actorOf(classmate), asked.id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("plagiarism: 403 not-a-member to outsiders, staff-only 403 to students", async () => {
    const f = await courseFixture();
    for (const target of [
      { type: "assessment" as const, id: f.published.id },
      { type: "exam" as const, id: f.exam.id },
    ]) {
      await expect(
        plagiarismDomain.assertCanManagePlagiarismTarget(f.outsider, target, "staff only"),
      ).rejects.toThrow(notMember);
      await expect(
        plagiarismDomain.assertCanManagePlagiarismTarget(f.student, target, "staff only"),
      ).rejects.toThrow(new ForbiddenError("staff only"));
      await expect(
        plagiarismDomain.assertCanManagePlagiarismTarget(f.teacher, target, "staff only"),
      ).resolves.toBeUndefined();
    }

    const pairKey = encodeURIComponent(
      `${f.teacher.userId}|${f.student.userId}|${f.problem.id}`,
    );
    for (const ctx of [`assessment:${f.published.id}`, `exam:${f.exam.id}`]) {
      const pairId = encodeURIComponent(`${ctx}:${pairKey}`);
      await expect(pairPageFor(f.users.outsider, pairId)).rejects.toMatchObject({
        status: 403,
        body: { message: "You are not a member of this course." },
      });
      await expect(pairPageFor(f.users.student, pairId)).rejects.toMatchObject({
        status: 403,
        body: { message: "Only course staff can view plagiarism diff." },
      });
    }
    await expect(
      pairPageFor(f.users.outsider, encodeURIComponent(`exam:missing:${pairKey}`)),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("context submissions: 403 not-a-member to outsiders, 404 for a missing context", async () => {
    const f = await courseFixture();
    for (const context of [
      { type: "assignment" as const, id: f.draft.id },
      { type: "exam" as const, id: f.draftExam.id },
    ]) {
      await expect(
        submissionDomain.listContextSubmissionsPaged({ actor: f.outsider, limit: 50, context }),
      ).rejects.toThrow(notMember);
      await expect(
        submissionDomain.listContextSubmissionsPaged({ actor: f.student, limit: 50, context }),
      ).rejects.toThrow(new ForbiddenError("Not authorized to view context submissions."));
    }
    await expect(
      submissionDomain.listContextSubmissionsPaged({
        actor: f.outsider,
        limit: 50,
        context: { type: "exam", id: "missing" },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
