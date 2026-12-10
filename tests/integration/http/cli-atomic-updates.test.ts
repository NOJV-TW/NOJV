import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiTokenDomain } from "@nojv/application";

import {
  createTestContest,
  createTestProblem,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";
import { callRoute, stubDomainOrchestration } from "./_harness";

vi.setConfig({ testTimeout: 60_000 });

vi.mock("#lib/auth.server.js", () => ({
  getAuth: () => ({
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const userId = headers.get("x-test-user-id");
        if (!userId) return null;
        const { testPrisma } = await import("../../fixtures/factories");
        const user = await testPrisma.user.findUnique({ where: { id: userId } });
        return user ? { session: { id: "test-session", userId }, user } : null;
      },
    },
  }),
}));

const catchAll = await import("../../../apps/web/src/routes/api/[...rest]/+server");

beforeEach(async () => {
  await stubDomainOrchestration();
  vi.stubEnv("SANDBOX_IMAGE", `sandbox@sha256:${"a".repeat(64)}`);
});

type Json = Record<string, unknown>;
const HOUR = 3_600_000;
const iso = (offsetHours: number) => new Date(Date.now() + offsetHours * HOUR).toISOString();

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

async function call(session: Session | null, method: string, path: string, body?: unknown) {
  const res = await callRoute({
    path,
    method,
    module: catchAll,
    ...(session
      ? {
          headers: { authorization: `Bearer ${session.token}`, "x-nojv-client": "cli/0.1.0" },
        }
      : {}),
    ...(body === undefined ? {} : { body }),
  });
  const text = res.status === 204 ? "" : await res.text();
  const json = (
    text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null
  ) as Json | null;
  return { status: res.status, json };
}

async function createCourse(teacher: Session, title = "Algorithms") {
  const created = await call(teacher, "POST", "/api/courses", {
    title,
    description: "Sorting, graphs and dynamic programming.",
  });
  expect(created.status).toBe(201);
  return String(created.json?.id);
}

async function gradedProblem(authorId: string) {
  const problem = await createTestProblem({ authorId });
  await testPrisma.testcaseSet.updateMany({
    where: { problemId: problem.id },
    data: { weight: 100 },
  });
  return problem;
}

describe("course updates apply all or nothing", () => {
  it("keeps an archived course archived when the merged settings are invalid", async () => {
    const teacher = await signIn("teacher");
    const courseId = await createCourse(teacher);
    expect(
      (await call(teacher, "PATCH", `/api/courses/${courseId}`, { archived: true })).status,
    ).toBe(200);

    const rejected = await call(teacher, "PATCH", `/api/courses/${courseId}`, {
      archived: false,
      semester: 2,
    });
    expect(rejected.status).toBe(400);
    await expect(
      testPrisma.course.findUniqueOrThrow({ where: { id: courseId } }),
    ).resolves.toMatchObject({ archived: true, semester: null });

    const restored = await call(teacher, "PATCH", `/api/courses/${courseId}`, {
      archived: false,
      academicYear: 115,
      semester: 2,
    });
    expect(restored.json).toMatchObject({ archived: false, academicYear: 115, semester: 2 });
  });

  it("rolls back a username correction when the role change is refused", async () => {
    const teacher = await signIn("teacher");
    const courseId = await createCourse(teacher);
    await call(teacher, "POST", `/api/courses/${courseId}/members`, {
      usernames: ["pending_typo"],
    });
    const pending = await testPrisma.courseMembership.findFirstOrThrow({
      where: { courseId, pendingUsername: "pending_typo" },
    });
    const path = `/api/courses/${courseId}/members/${pending.id}`;

    const refused = await call(teacher, "PATCH", path, {
      username: "pending_fixed",
      role: "teacher",
    });
    expect(refused.status).toBe(403);
    await expect(
      testPrisma.courseMembership.findUniqueOrThrow({ where: { id: pending.id } }),
    ).resolves.toMatchObject({ pendingUsername: "pending_typo", role: "student" });

    const applied = await call(teacher, "PATCH", path, {
      username: "pending_fixed",
      role: "ta",
    });
    expect(applied.status).toBe(200);
    await expect(
      testPrisma.courseMembership.findUniqueOrThrow({ where: { id: pending.id } }),
    ).resolves.toMatchObject({ pendingUsername: "pending_fixed", role: "ta" });
  });
});

describe("assignment updates", () => {
  it("lists one course's assignments without the cross-course cap", async () => {
    const teacher = await signIn("teacher");
    const busyCourseId = await createCourse(teacher, "Busy course");
    const quietCourseId = await createCourse(teacher, "Quiet course");
    await testPrisma.assessment.createMany({
      data: Array.from({ length: 101 }, (_, index) => ({
        courseId: busyCourseId,
        createdByUserId: teacher.user.id,
        title: `Open ${String(index)}`,
        summary: "",
        status: "published",
        opensAt: new Date(Date.now() - HOUR),
        closesAt: new Date(Date.now() + 24 * HOUR),
      })),
    });
    const closed = await testPrisma.assessment.create({
      data: {
        courseId: quietCourseId,
        createdByUserId: teacher.user.id,
        title: "Closed long ago",
        summary: "",
        status: "published",
        opensAt: new Date(Date.now() - 72 * HOUR),
        closesAt: new Date(Date.now() - 48 * HOUR),
      },
    });

    const listed = await call(teacher, "GET", `/api/assignments?courseId=${quietCourseId}`);
    expect(listed.status).toBe(200);
    expect(listed.json).toMatchObject({
      items: [{ id: closed.id, courseId: quietCourseId, status: "closed" }],
      nextCursor: null,
    });
  });

  it("keeps an assignment published when the patch sent with a revert is rejected", async () => {
    const teacher = await signIn("teacher");
    const courseId = await createCourse(teacher);
    const problem = await gradedProblem(teacher.user.id);
    const created = await call(teacher, "POST", "/api/assignments", {
      courseId,
      title: "HW upcoming",
      opensAt: iso(24),
      dueAt: iso(48),
      problems: [{ problemId: problem.id, points: 100 }],
      allowedLanguages: ["python"],
      status: "published",
    });
    expect(created.status).toBe(201);
    const assignmentId = String(created.json?.id);

    const rejected = await call(teacher, "PATCH", `/api/assignments/${assignmentId}`, {
      status: "draft",
      dueAt: iso(72),
    });
    expect(rejected.status).toBe(400);
    await expect(
      testPrisma.assessment.findUniqueOrThrow({ where: { id: assignmentId } }),
    ).resolves.toMatchObject({ status: "published" });

    const reverted = await call(teacher, "PATCH", `/api/assignments/${assignmentId}`, {
      status: "draft",
      title: "HW reverted",
    });
    expect(reverted.status).toBe(200);
    await expect(
      testPrisma.assessment.findUniqueOrThrow({ where: { id: assignmentId } }),
    ).resolves.toMatchObject({ status: "draft", title: "HW reverted" });
  });
});

describe("contest updates", () => {
  it("leaves the settings alone when publishing in the same request fails", async () => {
    const teacher = await signIn("teacher");
    const problem = await createTestProblem({ authorId: teacher.user.id });
    const id = `cli-atomic-${String(Date.now())}`;
    const created = await call(teacher, "POST", "/api/contests", {
      id,
      title: "Atomic Cup",
      summary: "Publishing must be all or nothing",
      startsAt: iso(1),
      endsAt: iso(3),
      problems: [{ problemId: problem.id }],
      draft: true,
    });
    expect(created.status).toBe(201);

    const refused = await call(teacher, "PATCH", `/api/contests/${id}`, {
      title: "Renamed Cup",
      visibility: "published",
    });
    expect(refused.status).toBe(400);
    await expect(
      testPrisma.contest.findUniqueOrThrow({ where: { id } }),
    ).resolves.toMatchObject({ title: "Atomic Cup", visibility: "draft" });

    const published = await call(teacher, "PATCH", `/api/contests/${id}`, {
      title: "Renamed Cup",
      allowedLanguages: ["python"],
      visibility: "published",
    });
    expect(published.status).toBe(200);
    expect(published.json).toMatchObject({ title: "Renamed Cup", visibility: "published" });
  });

  it("rejects a blank invite code", async () => {
    const teacher = await signIn("teacher");
    const problem = await createTestProblem({ authorId: teacher.user.id });
    const created = await call(teacher, "POST", "/api/contests", {
      id: `cli-blank-${String(Date.now())}`,
      title: "Blank Cup",
      summary: "An invite code must not be blank",
      startsAt: iso(1),
      endsAt: iso(3),
      problems: [{ problemId: problem.id }],
      inviteCode: "   ",
    });
    expect(created.status).toBe(400);
    expect(created.json).toMatchObject({ code: "invalid_request" });
  });

  it("refuses to change a started contest's problems but accepts the same list", async () => {
    const teacher = await signIn("teacher");
    const problem = await createTestProblem({ authorId: teacher.user.id });
    const other = await createTestProblem({ authorId: teacher.user.id });
    const contest = await createTestContest({
      createdByUserId: teacher.user.id,
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + HOUR),
    });
    await testPrisma.contestProblem.create({
      data: { contestId: contest.id, problemId: problem.id, ordinal: 1, points: 100 },
    });

    const changed = await call(teacher, "PATCH", `/api/contests/${contest.id}`, {
      title: "Changed mid-contest",
      problems: [{ problemId: other.id }],
    });
    expect(changed.status).toBe(409);
    expect(changed.json).toMatchObject({ code: "window_closed" });
    await expect(
      testPrisma.contestProblem.findMany({ where: { contestId: contest.id } }),
    ).resolves.toMatchObject([{ problemId: problem.id }]);
    await expect(
      testPrisma.contest.findUniqueOrThrow({ where: { id: contest.id } }),
    ).resolves.toMatchObject({ title: contest.title });

    const same = await call(teacher, "PATCH", `/api/contests/${contest.id}`, {
      title: "Renamed mid-contest",
      problems: [{ problemId: problem.id, points: 100 }],
    });
    expect(same.status).toBe(200);
    expect(same.json).toMatchObject({ title: "Renamed mid-contest" });
  });

  it("refuses CLI registration for a running contest but not in the browser", async () => {
    const student = await signIn();
    const contest = await createTestContest({
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + HOUR),
    });
    const path = `/api/contests/${contest.id}/registration`;

    const viaCli = await call(student, "PUT", path, {});
    expect(viaCli.status).toBe(403);
    expect(viaCli.json).toMatchObject({ code: "contest_cli_forbidden" });

    const inBrowser = await callRoute({
      path,
      method: "PUT",
      module: catchAll,
      user: student.user,
      body: {},
    });
    expect(inBrowser.status).toBe(200);
  });
});
