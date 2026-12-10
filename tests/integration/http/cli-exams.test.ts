import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiTokenDomain } from "@nojv/application";

import {
  createTestCourse,
  createTestExam,
  createTestProblem,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";
import { callRoute, stubDomainOrchestration } from "./_harness";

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

const HOUR = 3_600_000;

async function credential(userId: string) {
  const { token } = await apiTokenDomain.createApiToken({
    expiresInDays: 30,
    name: "integration",
    userId,
  });
  return token;
}

function call(token: string, path: string, method = "GET", body?: unknown) {
  return callRoute({
    path,
    method,
    module: catchAll,
    headers: { authorization: `Bearer ${token}`, "x-nojv-client": "cli/0.1.0" },
    ...(body === undefined ? {} : { body }),
  });
}

async function setup() {
  const teacher = await createTestUser({ platformRole: "teacher" });
  const student = await createTestUser();
  const outsider = await createTestUser();
  const course = await createTestCourse({ ownerId: teacher.id });
  await testPrisma.courseMembership.createMany({
    data: [
      { courseId: course.id, userId: teacher.id, role: "teacher", status: "active" },
      { courseId: course.id, userId: student.id, role: "student", status: "active" },
      {
        courseId: course.id,
        pendingUsername: "pending_kid",
        role: "student",
        status: "active",
      },
    ],
  });
  const problem = await createTestProblem({ authorId: teacher.id });
  return {
    teacher,
    student,
    outsider,
    course,
    problem,
    tokens: {
      teacher: await credential(teacher.id),
      student: await credential(student.id),
      outsider: await credential(outsider.id),
    },
  };
}

function iso(offsetMs: number) {
  return new Date(Date.now() + offsetMs).toISOString();
}

beforeEach(async () => {
  await stubDomainOrchestration();
});

describe("exam management from the CLI", () => {
  it("lets course staff create, configure, publish and delete exams", async () => {
    const f = await setup();
    const created = await call(f.tokens.teacher, "/api/exams", "POST", {
      courseId: f.course.id,
      title: "Midterm",
      startsAt: iso(HOUR),
      endsAt: iso(3 * HOUR),
      allowedLanguages: ["python"],
      problems: [{ problemId: f.problem.id, points: 60 }],
    });
    expect(created.status).toBe(201);
    const exam = await created.json();
    expect(created.headers.get("location")).toBe(`/api/exams/${exam.id}`);
    expect(exam).toMatchObject({
      title: "Midterm",
      status: "draft",
      courseId: f.course.id,
      totalPoints: 60,
      problems: [{ letter: "A", points: 60 }],
    });
    expect(JSON.stringify(exam)).not.toMatch(/"password"|passwordHash|passwordCiphertext/);

    const network = await call(f.tokens.teacher, `/api/exams/${exam.id}`, "PATCH", {
      pageLockEnabled: true,
      ipBindingEnabled: true,
      ipViolationMode: "notify",
      ipWhitelistEnabled: true,
      ipWhitelist: ["192.0.2.0/24"],
    });
    expect(network.status).toBe(200);
    await expect(network.json()).resolves.toMatchObject({
      pageLockEnabled: true,
      ipBindingEnabled: true,
      ipViolationMode: "notify",
      ipWhitelistEnabled: true,
      ipWhitelist: ["192.0.2.0/24"],
    });

    const points = await call(f.tokens.teacher, `/api/exams/${exam.id}`, "PATCH", {
      problems: [{ problemId: exam.problems[0].problemId, points: 100 }],
      gradingRevision: exam.gradingRevision,
    });
    expect(points.status).toBe(200);
    await expect(points.json()).resolves.toMatchObject({ totalPoints: 100 });

    const published = await call(f.tokens.teacher, `/api/exams/${exam.id}`, "PATCH", {
      status: "published",
    });
    expect(published.status).toBe(200);
    await expect(published.json()).resolves.toMatchObject({ status: "upcoming" });

    const again = await call(f.tokens.teacher, `/api/exams/${exam.id}`, "PATCH", {
      status: "published",
    });
    expect(again.status).toBe(400);

    const publishedDelete = await call(f.tokens.teacher, `/api/exams/${exam.id}`, "DELETE");
    expect(publishedDelete.status).toBe(409);

    const draft = await createTestExam({ courseId: f.course.id, status: "draft" });
    const courseList = await call(f.tokens.teacher, `/api/exams?courseId=${f.course.id}`);
    expect(courseList.status).toBe(200);
    const { items, nextCursor } = await courseList.json();
    expect(nextCursor).toBeNull();
    expect(items.map((row: { id: string }) => row.id).sort()).toEqual(
      [exam.id, draft.id].sort(),
    );

    const removed = await call(f.tokens.teacher, `/api/exams/${draft.id}`, "DELETE");
    expect(removed.status).toBe(204);
    expect(await testPrisma.exam.findUnique({ where: { id: draft.id } })).toBeNull();
  }, 60_000);

  it("shows the proctoring roster, violations and results, and resets and releases students", async () => {
    const f = await setup();
    const exam = await createTestExam({
      courseId: f.course.id,
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + HOUR),
      ipBindingEnabled: true,
      totalPoints: 100,
    });
    await testPrisma.examProblem.create({
      data: { examId: exam.id, problemId: f.problem.id, ordinal: 1, points: 100 },
    });
    await testPrisma.participation.create({
      data: {
        type: "exam",
        examId: exam.id,
        userId: f.student.id,
        status: "active",
        ipPin: "198.51.100.7",
      },
    });
    await testPrisma.activeExamSession.create({
      data: { examId: exam.id, userId: f.student.id },
    });
    await testPrisma.ipViolationLog.create({
      data: {
        examId: exam.id,
        userId: f.student.id,
        violationType: "binding",
        expectedIp: "198.51.100.7",
        actualIp: "203.0.113.9",
      },
    });

    const candidates = await call(f.tokens.teacher, `/api/exams/${exam.id}/candidates`);
    expect(candidates.status).toBe(200);
    const roster = await candidates.json();
    expect(roster.nextCursor).toBeNull();
    expect(roster.items).toHaveLength(2);
    const row = roster.items.find((c: { userId: string | null }) => c.userId === f.student.id);
    expect(row).toMatchObject({
      username: f.student.username,
      state: "active",
      ipPin: "198.51.100.7",
      ipViolations: 1,
      leaveAttempts: 0,
    });
    expect(Object.keys(row).sort()).toEqual(
      [
        "ipPin",
        "ipViolations",
        "lastIpViolationAt",
        "leaveAttempts",
        "membershipId",
        "name",
        "startedAt",
        "state",
        "submittedAt",
        "userId",
        "username",
      ].sort(),
    );
    expect(roster.items).toContainEqual(
      expect.objectContaining({ userId: null, username: "pending_kid", state: "idle" }),
    );

    const violations = await call(f.tokens.teacher, `/api/exams/${exam.id}/ip-violations`);
    expect(violations.status).toBe(200);
    await expect(violations.json()).resolves.toMatchObject({
      items: [{ userId: f.student.id, violationType: "binding", actualIp: "203.0.113.9" }],
      nextCursor: null,
    });

    const results = await call(f.tokens.teacher, `/api/exams/${exam.id}/results`);
    expect(results.status).toBe(200);
    await expect(results.json()).resolves.toMatchObject({
      problems: [{ problemId: f.problem.id, letter: "A", points: 100 }],
      stats: { studentCount: 2, totalPoints: 100 },
    });

    const reset = await call(
      f.tokens.teacher,
      `/api/exams/${exam.id}/ip-bindings/${f.student.id}`,
      "DELETE",
    );
    expect(reset.status).toBe(204);
    const participation = await testPrisma.participation.findFirstOrThrow({
      where: { examId: exam.id, userId: f.student.id },
    });
    expect(participation.ipPin).toBeNull();

    const release = await call(
      f.tokens.teacher,
      `/api/exams/${exam.id}/sessions/${f.student.id}`,
      "DELETE",
    );
    expect(release.status).toBe(204);
    const session = await testPrisma.activeExamSession.findFirstOrThrow({
      where: { examId: exam.id, userId: f.student.id },
    });
    expect(session.releaseReason).toBe("released_by_instructor");

    const releaseAgain = await call(
      f.tokens.teacher,
      `/api/exams/${exam.id}/sessions/${f.student.id}`,
      "DELETE",
    );
    expect(releaseAgain.status).toBe(404);
  }, 60_000);
});

describe("exam reads for students and outsiders", () => {
  it("lists exams with times only and refuses every other exam read to a student", async () => {
    const f = await setup();
    const exam = await createTestExam({
      courseId: f.course.id,
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + HOUR),
    });
    await testPrisma.examProblem.create({
      data: { examId: exam.id, problemId: f.problem.id, ordinal: 1, points: 100 },
    });
    const draft = await createTestExam({ courseId: f.course.id, status: "draft" });

    for (const path of ["/api/exams", `/api/exams?courseId=${f.course.id}`]) {
      const res = await call(f.tokens.student, path);
      expect(res.status).toBe(200);
      const { items } = await res.json();
      expect(items).toEqual([
        {
          id: exam.id,
          courseId: f.course.id,
          courseTitle: f.course.title,
          title: exam.title,
          status: "running",
          startsAt: exam.startsAt.toISOString(),
          endsAt: exam.endsAt.toISOString(),
        },
      ]);
    }

    for (const suffix of ["", "/candidates", "/ip-violations", "/results"]) {
      const res = await call(f.tokens.student, `/api/exams/${exam.id}${suffix}`);
      expect(res.status, suffix).toBe(403);
      await expect(res.json()).resolves.toMatchObject({ code: "exam_cli_forbidden" });
    }
    const patch = await call(f.tokens.student, `/api/exams/${exam.id}`, "PATCH", {
      title: "Hijacked",
    });
    expect(patch.status).toBe(403);
    await expect(patch.json()).resolves.toMatchObject({ code: "exam_cli_forbidden" });
    const release = await call(
      f.tokens.student,
      `/api/exams/${exam.id}/sessions/${f.student.id}`,
      "DELETE",
    );
    expect(release.status).toBe(403);

    const hidden = await call(f.tokens.student, `/api/exams/${draft.id}`);
    expect(hidden.status).toBe(404);

    const create = await call(f.tokens.student, "/api/exams", "POST", {
      courseId: f.course.id,
      title: "Not mine",
      startsAt: iso(HOUR),
      endsAt: iso(2 * HOUR),
    });
    expect(create.status).toBe(403);
  }, 60_000);

  it("tells users outside the course they are not members", async () => {
    const f = await setup();
    const exam = await createTestExam({ courseId: f.course.id });
    const draft = await createTestExam({ courseId: f.course.id, status: "draft" });

    for (const id of [exam.id, draft.id]) {
      const detail = await call(f.tokens.outsider, `/api/exams/${id}`);
      expect(detail.status).toBe(403);
    }
    const results = await call(f.tokens.outsider, `/api/exams/${exam.id}/results`);
    expect(results.status).toBe(403);
    const list = await call(f.tokens.outsider, "/api/exams");
    await expect(list.json()).resolves.toEqual({ items: [], nextCursor: null });
    const courseList = await call(f.tokens.outsider, `/api/exams?courseId=${f.course.id}`);
    expect(courseList.status).toBe(403);
  }, 60_000);
});
