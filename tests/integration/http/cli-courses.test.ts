import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiTokenDomain } from "@nojv/application";

import {
  createTestProblem,
  createTestSubmission,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";
import { createClient } from "../../../packages/cli/src/lib/client";
import { callRoute, stubDomainOrchestration } from "./_harness";

vi.setConfig({ testTimeout: 60_000 });

const catchAll = await import("../../../apps/web/src/routes/api/[...rest]/+server");

beforeEach(async () => {
  await stubDomainOrchestration();
  vi.stubEnv("SANDBOX_IMAGE", `sandbox@sha256:${"a".repeat(64)}`);
});

type Json = Record<string, unknown>;

async function signIn(platformRole: "teacher" | "student" = "student") {
  const user = await createTestUser({ platformRole });
  const { token } = await apiTokenDomain.createApiToken({
    expiresInDays: 30,
    name: "integration",
    userId: user.id,
  });
  return { user, token };
}

type Session = Awaited<ReturnType<typeof signIn>>;

async function call(session: Session, method: string, path: string, body?: unknown) {
  const res = await callRoute({
    path,
    method,
    module: catchAll,
    headers: { authorization: `Bearer ${session.token}`, "x-nojv-client": "cli/0.1.0" },
    ...(body === undefined ? {} : { body }),
  });
  const text = res.status === 204 ? "" : await res.text();
  const json = (
    text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null
  ) as Json | null;
  return { status: res.status, headers: res.headers, json, text };
}

const iso = (offsetHours: number) =>
  new Date(Date.now() + offsetHours * 3_600_000).toISOString();

async function courseWithRoster() {
  const teacher = await signIn("teacher");
  const student = await signIn();
  const ta = await signIn();
  const outsider = await signIn("teacher");
  const created = await call(teacher, "POST", "/api/courses", {
    title: "Data Structures",
    description: "Lists, trees and graphs.",
    academicYear: 115,
    semester: 1,
  });
  expect(created.status).toBe(201);
  const courseId = String(created.json?.id);
  expect(created.headers.get("location")).toBe(`/api/courses/${courseId}`);
  const added = await call(teacher, "POST", `/api/courses/${courseId}/members`, {
    usernames: [student.user.username, "future_student"],
  });
  expect(added.json).toEqual({ added: 2, pendingCreated: 1, skipped: 0, reactivated: 0 });
  const promoted = await call(teacher, "POST", `/api/courses/${courseId}/members`, {
    usernames: [ta.user.username],
    role: "ta",
  });
  expect(promoted.status).toBe(200);
  return { teacher, student, ta, outsider, courseId };
}

async function publishedAssignment(teacher: Session, courseId: string) {
  const problem = await createTestProblem({ authorId: teacher.user.id });
  await testPrisma.testcaseSet.updateMany({
    where: { problemId: problem.id },
    data: { weight: 100 },
  });
  const created = await call(teacher, "POST", "/api/assignments", {
    courseId,
    title: "HW1",
    opensAt: iso(-24),
    dueAt: iso(48),
    problems: [{ problemId: problem.id, points: 100 }],
    allowedLanguages: ["python"],
    status: "published",
  });
  expect(created.status).toBe(201);
  const [attached] = created.json?.problems as { problemId: string; title: string }[];
  if (!attached) throw new Error("Assignment has no problem.");
  expect(attached.title).toBe(problem.title);
  return {
    problem: { id: attached.problemId, title: attached.title },
    assignmentId: String(created.json?.id),
    created,
  };
}

describe("nojv courses: course management", () => {
  it("creates, edits, archives and deletes a course with role checks", async () => {
    const { teacher, student, outsider, courseId } = await courseWithRoster();

    expect(
      (
        await call(student, "POST", "/api/courses", {
          title: "Not mine",
          description: "Students cannot create courses.",
        })
      ).status,
    ).toBe(403);

    const renamed = await call(teacher, "PATCH", `/api/courses/${courseId}`, {
      title: "Data Structures II",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.json).toMatchObject({
      title: "Data Structures II",
      description: "Lists, trees and graphs.",
      academicYear: 115,
      archived: false,
    });
    expect(
      (await call(student, "PATCH", `/api/courses/${courseId}`, { title: "Hijack" })).status,
    ).toBe(403);
    expect(
      (await call(outsider, "PATCH", `/api/courses/${courseId}`, { title: "Hijack" })).status,
    ).toBe(403);
    expect(
      (await call(teacher, "PATCH", `/api/courses/${courseId}`, { academicYear: null })).status,
    ).toBe(400);

    const archived = await call(teacher, "PATCH", `/api/courses/${courseId}`, {
      archived: true,
    });
    expect(archived.json).toMatchObject({ archived: true });
    expect(
      (await call(teacher, "PATCH", `/api/courses/${courseId}`, { title: "Frozen" })).status,
    ).toBeGreaterThanOrEqual(400);
    const restored = await call(teacher, "PATCH", `/api/courses/${courseId}`, {
      archived: false,
      title: "Data Structures III",
    });
    expect(restored.json).toMatchObject({ archived: false, title: "Data Structures III" });

    expect((await call(student, "DELETE", `/api/courses/${courseId}`)).status).toBe(403);
    expect((await call(teacher, "DELETE", `/api/courses/${courseId}`)).status).toBe(204);
    expect(await testPrisma.course.findUnique({ where: { id: courseId } })).toBeNull();
  });

  it("manages members, announcements, analytics and the problem library", async () => {
    const { teacher, student, ta, outsider, courseId } = await courseWithRoster();

    const staffView = await call(teacher, "GET", `/api/courses/${courseId}/members`);
    expect(staffView.status).toBe(200);
    const members = staffView.json?.items as Json[];
    const pending = members.find((m) => m.isPending);
    const studentRow = members.find((m) => m.userId === student.user.id);
    expect(pending).toMatchObject({ username: "future_student", canCorrectUsername: true });
    expect(studentRow).toMatchObject({ role: "student", email: student.user.email });
    expect(staffView.json?.nextCursor).toBeNull();

    const studentView = await call(student, "GET", `/api/courses/${courseId}/members`);
    const visible = studentView.json?.items as Json[];
    expect(visible.some((m) => m.isPending)).toBe(false);
    expect(visible.every((m) => m.email === null && m.canRemove === false)).toBe(true);
    expect((await call(outsider, "GET", `/api/courses/${courseId}/members`)).status).toBe(403);
    expect(
      (
        await call(student, "POST", `/api/courses/${courseId}/members`, {
          usernames: ["someone"],
        })
      ).status,
    ).toBe(403);

    const corrected = await call(
      teacher,
      "PATCH",
      `/api/courses/${courseId}/members/${String(pending?.membershipId)}`,
      { username: "future_student2" },
    );
    expect(corrected.json).toMatchObject({ username: "future_student2", isPending: true });
    const taRow = members.find((m) => m.userId === ta.user.id);
    expect(
      (
        await call(
          ta,
          "PATCH",
          `/api/courses/${courseId}/members/${String(studentRow?.membershipId)}`,
          {
            role: "ta",
          },
        )
      ).status,
    ).toBe(403);
    const demoted = await call(
      teacher,
      "PATCH",
      `/api/courses/${courseId}/members/${String(taRow?.membershipId)}`,
      { role: "student" },
    );
    expect(demoted.json).toMatchObject({ role: "student" });
    expect(
      (
        await call(
          teacher,
          "DELETE",
          `/api/courses/${courseId}/members/${String(pending?.membershipId)}`,
        )
      ).status,
    ).toBe(204);

    const posted = await call(teacher, "POST", `/api/courses/${courseId}/announcements`, {
      title: "Welcome",
      content: "First lecture on Monday.",
    });
    expect(posted.status).toBe(201);
    const announcementId = String(posted.json?.id);
    expect(posted.headers.get("location")).toBe(
      `/api/courses/${courseId}/announcements/${announcementId}`,
    );
    expect(posted.json).toMatchObject({ pinned: false, published: true, expiresAt: null });
    const pinned = await call(
      teacher,
      "PATCH",
      `/api/courses/${courseId}/announcements/${announcementId}`,
      { pinned: true },
    );
    expect(pinned.json).toMatchObject({ pinned: true, title: "Welcome" });
    const listed = await call(student, "GET", `/api/courses/${courseId}/announcements`);
    expect(listed.json?.items).toEqual([expect.objectContaining({ id: announcementId })]);
    const second = await call(teacher, "POST", `/api/courses/${courseId}/announcements`, {
      title: "Second",
      content: "Office hours moved.",
    });
    const firstPage = await call(
      student,
      "GET",
      `/api/courses/${courseId}/announcements?limit=1`,
    );
    expect(firstPage.json).toMatchObject({
      items: [expect.objectContaining({ id: announcementId })],
      nextCursor: announcementId,
    });
    const secondPage = await call(
      student,
      "GET",
      `/api/courses/${courseId}/announcements?limit=1&cursor=${announcementId}`,
    );
    expect(secondPage.json).toMatchObject({
      items: [expect.objectContaining({ id: String(second.json?.id) })],
      nextCursor: null,
    });
    expect(
      (
        await call(student, "POST", `/api/courses/${courseId}/announcements`, {
          title: "Spam",
          content: "Spam",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          teacher,
          "DELETE",
          `/api/courses/${courseId}/announcements/${announcementId}`,
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await call(
          teacher,
          "PATCH",
          `/api/courses/${courseId}/announcements/${announcementId}`,
          { pinned: false },
        )
      ).status,
    ).toBe(404);

    const analytics = await call(teacher, "GET", `/api/courses/${courseId}/analytics`);
    expect(analytics.json).toMatchObject({ studentCount: 2, assessmentCount: 0 });
    expect((await call(student, "GET", `/api/courses/${courseId}/analytics`)).status).toBe(403);

    const problem = await createTestProblem({ authorId: teacher.user.id });
    const addedProblems = await call(teacher, "POST", `/api/courses/${courseId}/problems`, {
      problemIds: [problem.id],
    });
    const [libraryProblemId] = addedProblems.json?.problemIds as string[];
    const library = await call(teacher, "GET", `/api/courses/${courseId}/problems`);
    expect(library.json?.items).toEqual([
      expect.objectContaining({ id: libraryProblemId, canRemove: true }),
    ]);
    expect((await call(student, "GET", `/api/courses/${courseId}/problems`)).status).toBe(403);
    expect(
      (
        await call(
          teacher,
          "DELETE",
          `/api/courses/${courseId}/problems/${String(libraryProblemId)}`,
        )
      ).status,
    ).toBe(204);
  });

  it("previews and copies a course into a new term", async () => {
    const { teacher, student, courseId } = await courseWithRoster();
    await publishedAssignment(teacher, courseId);

    const preview = await call(teacher, "GET", `/api/courses/${courseId}/rollover`);
    expect(preview.status).toBe(200);
    const activities = preview.json?.activities as Json[];
    expect(activities).toHaveLength(1);
    expect(preview.json?.sourceStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await call(student, "GET", `/api/courses/${courseId}/rollover`)).status).toBe(403);

    const copy = await call(teacher, "POST", `/api/courses/${courseId}/copies`, {
      newTitle: "Data Structures (next year)",
      academicYear: 116,
      semester: 1,
      sourceStart: preview.json?.sourceStart,
      targetStart: "2027-09-13",
      scheduleRevision: preview.json?.scheduleRevision,
    });
    expect(copy.status).toBe(201);
    const newId = String(copy.json?.id);
    expect(copy.headers.get("location")).toBe(`/api/courses/${newId}`);
    expect(copy.json).toMatchObject({
      title: "Data Structures (next year)",
      academicYear: 116,
    });
    expect(await testPrisma.assessment.count({ where: { courseId: newId } })).toBe(1);

    const stale = await call(teacher, "POST", `/api/courses/${courseId}/copies`, {
      newTitle: "Stale",
      academicYear: 116,
      semester: 2,
      sourceStart: preview.json?.sourceStart,
      targetStart: "2027-09-13",
      scheduleRevision: "0".repeat(64),
    });
    expect(stale.status).toBe(409);
  });
});

describe("nojv assignments: staff operations", () => {
  it("creates, edits, publishes, extends and deletes assignments", async () => {
    const { teacher, student, outsider, courseId } = await courseWithRoster();
    const problem = await createTestProblem({ authorId: teacher.user.id });

    const draft = await call(teacher, "POST", "/api/assignments", {
      courseId,
      title: "Draft HW",
      opensAt: iso(24),
      dueAt: iso(72),
      closesAt: iso(96),
      latePenalty: { type: "flat_late_penalty", penaltyPct: 20 },
      allowedLanguages: ["python", "cpp"],
      problems: [{ problemId: problem.id, points: 50 }],
    });
    expect(draft.status).toBe(201);
    const draftId = String(draft.json?.id);
    expect(draft.headers.get("location")).toBe(`/api/assignments/${draftId}`);
    expect(draft.json).toMatchObject({
      status: "draft",
      isManager: true,
      totalPoints: 50,
      latePenalty: { type: "flat_late_penalty", penaltyPct: 20 },
    });
    expect((await call(student, "GET", `/api/assignments/${draftId}`)).status).toBe(404);
    expect((await call(outsider, "GET", `/api/assignments/${draftId}`)).status).toBe(403);
    expect(
      (
        await call(student, "POST", "/api/assignments", {
          courseId,
          title: "Nope",
          opensAt: iso(1),
          dueAt: iso(2),
        })
      ).status,
    ).toBe(403);

    const edited = await call(teacher, "PATCH", `/api/assignments/${draftId}`, {
      title: "HW0",
      problems: [{ problemId: problem.id, points: 80 }],
      gradingRevision: draft.json?.gradingRevision,
      status: "published",
    });
    expect(edited.status).toBe(200);
    expect(edited.json).toMatchObject({ title: "HW0", status: "upcoming", totalPoints: 80 });
    expect((await call(student, "GET", `/api/assignments/${draftId}`)).status).toBe(200);
    expect((await call(outsider, "GET", `/api/assignments/${draftId}`)).status).toBe(403);
    expect(
      (await call(student, "PATCH", `/api/assignments/${draftId}`, { title: "x" })).status,
    ).toBe(403);

    const reverted = await call(teacher, "PATCH", `/api/assignments/${draftId}`, {
      status: "draft",
    });
    expect(reverted.json).toMatchObject({ status: "draft" });
    expect((await call(teacher, "DELETE", `/api/assignments/${draftId}`)).status).toBe(204);

    const { assignmentId, created } = await publishedAssignment(teacher, courseId);
    expect(created.json).toMatchObject({ status: "open" });
    expect(
      (await call(teacher, "PATCH", `/api/assignments/${assignmentId}`, { opensAt: iso(1) }))
        .status,
    ).toBe(400);
    const extended = await call(teacher, "PATCH", `/api/assignments/${assignmentId}`, {
      dueAt: iso(96),
      closesAt: iso(96),
    });
    expect(extended.status).toBe(200);
    expect(Date.parse(String(extended.json?.closesAt))).toBeGreaterThan(
      Date.now() + 90 * 3.6e6,
    );
    expect((await call(teacher, "DELETE", `/api/assignments/${assignmentId}`)).status).toBe(
      409,
    );

    const matrix = await call(teacher, "GET", `/api/assignments/${assignmentId}/matrix`);
    expect(matrix.status).toBe(200);
    expect(matrix.json).toMatchObject({ totalPoints: 100, studentCount: 2 });
    expect((await call(student, "GET", `/api/assignments/${assignmentId}/matrix`)).status).toBe(
      403,
    );
  });
});

describe("nojv grades, overrides and feedback", () => {
  it("serves the gradebook as JSON and CSV and manages overrides and feedback", async () => {
    const { teacher, student, outsider, courseId } = await courseWithRoster();
    const { problem, assignmentId } = await publishedAssignment(teacher, courseId);
    await testPrisma.assessment.update({
      where: { id: assignmentId },
      data: { dueAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() - 60_000) },
    });
    const membership = await testPrisma.courseMembership.findFirstOrThrow({
      where: { courseId, userId: student.user.id },
    });

    const created = await call(teacher, "POST", "/api/overrides", {
      context: { type: "assignment", assignmentId },
      courseMembershipId: membership.id,
      problemId: problem.id,
      overrideScore: 70,
      reason: "Manual grading",
    });
    expect(created.status).toBe(201);
    const overrideId = String(created.json?.id);
    expect(created.headers.get("location")).toBe(`/api/overrides/${overrideId}`);
    expect(created.json).toMatchObject({ assignmentId, examId: null, overrideScore: 70 });
    expect(
      (
        await call(student, "POST", "/api/overrides", {
          context: { type: "assignment", assignmentId },
          courseMembershipId: membership.id,
          problemId: problem.id,
          overrideScore: 100,
          reason: "Self-grading",
        })
      ).status,
    ).toBe(403);

    const aboveMax = await call(teacher, "POST", "/api/overrides", {
      context: { type: "assignment", assignmentId },
      courseMembershipId: membership.id,
      problemId: problem.id,
      overrideScore: 101,
      reason: "Too generous",
    });
    expect(aboveMax.status).toBe(400);
    expect(aboveMax.json?.detail).toContain("between 0 and 100");
    expect(
      (await call(teacher, "PATCH", `/api/overrides/${overrideId}`, { overrideScore: 101 }))
        .status,
    ).toBe(400);

    const overrides = await call(teacher, "GET", `/api/overrides?assignmentId=${assignmentId}`);
    expect(overrides.json?.items).toEqual([
      expect.objectContaining({ id: overrideId, username: student.user.username }),
    ]);
    expect((await call(teacher, "GET", "/api/overrides")).status).toBe(400);
    expect(
      (await call(student, "GET", `/api/overrides?assignmentId=${assignmentId}`)).status,
    ).toBe(403);
    const patched = await call(teacher, "PATCH", `/api/overrides/${overrideId}`, {
      overrideScore: 90,
    });
    expect(patched.json).toMatchObject({ overrideScore: 90, reason: "Manual grading" });

    const grades = await call(teacher, "GET", `/api/courses/${courseId}/grades`);
    expect(grades.status).toBe(200);
    const rows = grades.json?.rows as Json[];
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.userId === student.user.id)).toMatchObject({ total: 90 });
    const own = await call(student, "GET", `/api/courses/${courseId}/grades`);
    expect(own.json?.rows).toEqual([expect.objectContaining({ userId: student.user.id })]);
    expect((await call(outsider, "GET", `/api/courses/${courseId}/grades`)).status).toBe(403);

    const csv = await call(teacher, "GET", `/api/courses/${courseId}/grades.csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toBe("text/csv");
    expect(csv.headers.get("content-disposition")).toContain(`course-${courseId}-grades.csv`);
    const lines = csv.text.split("\n");
    expect(lines[0]).toBe("Student,,HW1,Total");
    expect(lines[2]).toBe("Max score,,100,100");
    expect(lines.some((line) => line.endsWith(`,${String(student.user.username)},90,90`))).toBe(
      true,
    );

    expect((await call(teacher, "DELETE", `/api/overrides/${overrideId}`)).status).toBe(204);

    const feedback = await call(teacher, "PUT", "/api/feedback", {
      context: { type: "assignment", assignmentId },
      courseMembershipId: membership.id,
      problemId: problem.id,
      comment: "Check the empty input.",
    });
    expect(feedback.status).toBe(200);
    expect(feedback.json).toMatchObject({ comment: "Check the empty input.", assignmentId });
    const listed = await call(teacher, "GET", `/api/feedback?assignmentId=${assignmentId}`);
    expect(listed.json?.items).toEqual([
      expect.objectContaining({ id: feedback.json?.id, problemTitle: problem.title }),
    ]);
    expect(
      (await call(student, "GET", `/api/feedback?assignmentId=${assignmentId}`)).status,
    ).toBe(403);
    expect(
      (await call(teacher, "DELETE", `/api/feedback/${String(feedback.json?.id)}`)).status,
    ).toBe(204);
  });
});

describe("nojv submissions list for staff", () => {
  it("lists every submission in a managed activity and refuses students", async () => {
    const { teacher, student, ta, outsider, courseId } = await courseWithRoster();
    const { problem, assignmentId } = await publishedAssignment(teacher, courseId);
    const submission = await createTestSubmission({
      userId: student.user.id,
      problemId: problem.id,
      assessmentId: assignmentId,
      courseId,
      score: 100,
    });
    const query = `/api/submissions/history?context=assignment&id=${assignmentId}`;

    for (const staff of [teacher, ta]) {
      const listed = await call(staff, "GET", query);
      expect(listed.status, listed.text).toBe(200);
      expect(listed.json).toMatchObject({ totalCount: 1, page: 1 });
      expect(listed.json?.items).toEqual([
        expect.objectContaining({
          id: submission.id,
          user: expect.objectContaining({ username: student.user.username }),
          problem: expect.objectContaining({ id: problem.id, title: problem.title }),
        }),
      ]);
    }
    const filtered = await call(
      teacher,
      "GET",
      `${query}&userSearch=${encodeURIComponent(teacher.user.username ?? "")}`,
    );
    expect(filtered.json?.totalCount).toBe(0);

    for (const denied of [student, outsider]) {
      const res = await call(denied, "GET", query);
      expect(res.status).toBe(403);
    }
    const own = await call(student, "GET", "/api/submissions/history");
    expect(own.status).toBe(200);
    expect(own.json?.items).toEqual([expect.objectContaining({ id: submission.id })]);
  });
});

describe("nojv rejudges", () => {
  it("starts, watches and cancels a rejudge through one entry point", async () => {
    const { teacher, student, courseId } = await courseWithRoster();
    const { problem, assignmentId } = await publishedAssignment(teacher, courseId);
    const submission = await createTestSubmission({
      userId: student.user.id,
      problemId: problem.id,
      assessmentId: assignmentId,
      courseId,
      score: 100,
    });

    expect(
      (await call(teacher, "POST", "/api/rejudges", { submissionId: "missing" })).status,
    ).toBe(404);
    expect(
      (await call(student, "POST", "/api/rejudges", { submissionId: submission.id })).status,
    ).toBe(403);
    expect(
      (
        await call(teacher, "POST", "/api/rejudges", {
          submissionId: submission.id,
          problemId: problem.id,
        })
      ).status,
    ).toBe(400);

    const single = await call(teacher, "POST", "/api/rejudges", {
      submissionId: submission.id,
    });
    expect(single.status).toBe(202);
    const workflowId = String(single.json?.workflowId);
    expect(single.json).toEqual({ workflowId, status: "queued" });
    expect(single.headers.get("location")).toBe(`/api/rejudges/${workflowId}`);

    const progress = await call(teacher, "GET", `/api/rejudges/${workflowId}`);
    expect(progress.status).toBe(200);
    expect(progress.json).toMatchObject({ total: 1 });
    expect((await call(student, "GET", `/api/rejudges/${workflowId}`)).status).toBe(403);

    const cancelled = await call(teacher, "POST", `/api/rejudges/${workflowId}/cancellation`);
    expect([200, 202]).toContain(cancelled.status);
    expect(cancelled.headers.get("location")).toBe(`/api/rejudges/${workflowId}`);

    const batch = await call(teacher, "POST", "/api/rejudges", {
      problemId: problem.id,
      assignmentId,
    });
    expect(batch.status).toBe(202);
    const active = await call(
      teacher,
      "GET",
      `/api/rejudges?problemId=${problem.id}&assignmentId=${assignmentId}`,
    );
    expect(active.status).toBe(200);
    expect(active.json?.nextCursor).toBeNull();
  });
});

describe("the CLI's typed client against the staff operations", () => {
  it("unwraps created resources and downloads the gradebook CSV", async () => {
    const teacher = await signIn("teacher");
    const client = createClient({
      url: "http://localhost:5173",
      token: teacher.token,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const raw = request.method === "GET" ? "" : await request.text();
        return callRoute({
          path: new URL(request.url).pathname + new URL(request.url).search,
          method: request.method,
          module: catchAll,
          headers: Object.fromEntries(request.headers),
          ...(raw ? { body: JSON.parse(raw) as unknown } : {}),
        });
      },
    });
    const { headers, body } = await client.courses.create({
      title: "SDK course",
      description: "Created through the SDK.",
    });
    expect(headers.location).toBe(`/api/courses/${body.id}`);
    const csv = await client.courses.gradesCsv({ courseId: body.id });
    await expect(csv.text()).resolves.toBe("Student,,Total\n,,\nMax score,,0");
  });
});
