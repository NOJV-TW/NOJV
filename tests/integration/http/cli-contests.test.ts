import { beforeAll, describe, expect, it, vi } from "vitest";

import { apiTokenDomain, configureDomainOrchestration } from "@nojv/application";

import {
  createTestContest,
  createTestCourse,
  createTestExam,
  createTestProblem,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";
import { callRoute } from "./_harness";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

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

beforeAll(async () => {
  await import("../../../apps/web/src/hooks.server");
  const noop = async () => undefined;
  configureDomainOrchestration({
    cancelAssignmentDueSoon: noop,
    cancelContestLifecycle: noop,
    cancelExamAutoClose: noop,
    describeSubmissionJudge: async () => null,
    dispatchPlagiarismCheck: noop,
    dispatchRegistryGarbageCollect: noop,
    dispatchJudgeExecution: noop,
    dispatchJudgeCleanup: noop,
    ensureAssignmentDueSoon: noop,
    ensureContestLifecycle: noop,
    ensureExamAutoClose: noop,
    probeTemporal: noop,
    replaceAssignmentDueSoon: noop,
    replaceContestLifecycle: noop,
    replaceExamAutoClose: noop,
    terminateSubmissionJudge: noop,
  });
});

const HOUR = 3_600_000;

async function credential(userId: string) {
  const { token } = await apiTokenDomain.createApiToken({
    expiresInDays: 30,
    name: "integration",
    userId,
  });
  return { authorization: `Bearer ${token}`, "x-nojv-client": "cli/0.1.0" };
}

async function actor(platformRole: "student" | "teacher" = "student") {
  const user = await createTestUser({ platformRole });
  return { user, headers: await credential(user.id) };
}

function call(
  headers: Record<string, string> | null,
  path: string,
  method = "GET",
  body?: unknown,
  user?: { id: string },
) {
  return callRoute({
    path,
    method,
    module: catchAll,
    ...(headers ? { headers } : {}),
    ...(user ? { user } : {}),
    ...(body === undefined ? {} : { body }),
  });
}

async function expectCode(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  await expect(res.json()).resolves.toMatchObject({ code });
}

async function runningContest(organizerId: string, problemId: string) {
  const contest = await createTestContest({
    id: `cli-run-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`,
    createdByUserId: organizerId,
    startsAt: new Date(Date.now() - HOUR),
    endsAt: new Date(Date.now() + HOUR),
    allowedLanguages: ["python"],
  });
  await testPrisma.contestProblem.create({
    data: { contestId: contest.id, problemId, ordinal: 1, points: 100 },
  });
  return contest;
}

describe("contests over the CLI", () => {
  it("lets an organiser create, edit, publish and delete contests", async () => {
    const teacher = await actor("teacher");
    const student = await actor();
    const problem = await createTestProblem({ authorId: teacher.user.id });
    const startsAt = new Date(Date.now() + HOUR).toISOString();
    const endsAt = new Date(Date.now() + 3 * HOUR).toISOString();
    const id = `cli-new-${String(Date.now())}`;

    const created = await call(teacher.headers, "/api/contests", "POST", {
      id,
      title: "CLI Cup",
      summary: "A contest made from the CLI",
      startsAt,
      endsAt,
      allowedLanguages: ["python"],
      problems: [{ problemId: problem.id }],
      inviteCode: "SECRET-1",
      draft: true,
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("location")).toBe(`/api/contests/${id}`);
    await expect(created.json()).resolves.toMatchObject({
      id,
      visibility: "draft",
      isManager: true,
      inviteCode: "SECRET-1",
      problems: [{ ordinal: 1, title: problem.title }],
    });

    await expectCode(await call(student.headers, `/api/contests/${id}`), 404, "not_found");
    await expectCode(
      await call(student.headers, `/api/contests/${id}`, "PATCH", { title: "Hijacked" }),
      403,
      "forbidden",
    );

    const edited = await call(teacher.headers, `/api/contests/${id}`, "PATCH", {
      title: "CLI Cup II",
      scoreboardMode: "frozen",
      frozenAt: new Date(Date.now() + 2 * HOUR).toISOString(),
    });
    expect(edited.status).toBe(200);
    await expect(edited.json()).resolves.toMatchObject({
      title: "CLI Cup II",
      scoreboardMode: "frozen",
    });

    const published = await call(teacher.headers, `/api/contests/${id}`, "PATCH", {
      visibility: "published",
    });
    expect(published.status).toBe(200);
    await expect(published.json()).resolves.toMatchObject({ visibility: "published" });

    const unfrozen = await call(teacher.headers, `/api/contests/${id}`, "PATCH", {
      frozenAt: null,
    });
    await expect(unfrozen.json()).resolves.toMatchObject({
      frozenAt: null,
      allowedLanguages: ["python"],
      scoreboardMode: "frozen",
    });

    await expectCode(
      await call(teacher.headers, `/api/contests/${id}`, "DELETE"),
      400,
      "invalid_request",
    );

    const draftId = `${id}-d`;
    await call(teacher.headers, "/api/contests", "POST", {
      id: draftId,
      title: "Scratch",
      summary: "Will be deleted",
      startsAt,
      endsAt,
      problems: [{ problemId: problem.id }],
      draft: true,
    });
    const removed = await call(teacher.headers, `/api/contests/${draftId}`, "DELETE");
    expect(removed.status).toBe(204);
    expect(await testPrisma.contest.findUnique({ where: { id: draftId } })).toBeNull();

    await expectCode(
      await call(student.headers, "/api/contests", "POST", {
        id: `${id}-s`,
        title: "Nope",
        summary: "Students cannot",
        startsAt,
        endsAt,
        problems: [{ problemId: problem.id }],
      }),
      403,
      "forbidden",
    );
  });

  it("registers and unregisters students, with the invite code for private contests", async () => {
    const student = await actor();
    const open = await createTestContest({
      startsAt: new Date(Date.now() + HOUR),
      endsAt: new Date(Date.now() + 2 * HOUR),
    });
    const closed = await createTestContest({
      inviteCode: `CODE-${String(Date.now())}`,
      startsAt: new Date(Date.now() + HOUR),
      endsAt: new Date(Date.now() + 2 * HOUR),
    });

    const listed = await call(student.headers, "/api/contests");
    expect(listed.status).toBe(200);
    const list = (await listed.json()) as { items: { id: string }[]; nextCursor: null };
    expect(list.items.map((c) => c.id)).toContain(open.id);
    expect(list.nextCursor).toBeNull();

    const joined = await call(
      student.headers,
      `/api/contests/${open.id}/registration`,
      "PUT",
      {},
    );
    expect(joined.status).toBe(200);
    await expect(joined.json()).resolves.toEqual({ contestId: open.id, status: "registered" });

    const detail = await call(student.headers, `/api/contests/${open.id}`);
    await expect(detail.json()).resolves.toMatchObject({
      registration: { status: "registered" },
      isManager: false,
      inviteCode: null,
      problemsHidden: true,
      problems: null,
    });

    const left = await call(student.headers, `/api/contests/${open.id}/registration`, "DELETE");
    expect(left.status).toBe(204);
    const again = await call(
      student.headers,
      `/api/contests/${open.id}/registration`,
      "DELETE",
    );
    expect(again.status).toBe(204);

    await expectCode(
      await call(student.headers, `/api/contests/${closed.id}/registration`, "PUT", {}),
      403,
      "invite_code_required",
    );
    await expectCode(
      await call(student.headers, `/api/contests/${closed.id}`),
      404,
      "not_found",
    );
    const withCode = await call(
      student.headers,
      `/api/contests/${closed.id}/registration`,
      "PUT",
      {
        inviteCode: closed.inviteCode,
      },
    );
    expect(withCode.status).toBe(200);
    const visible = await call(student.headers, `/api/contests/${closed.id}`);
    expect(visible.status).toBe(200);
  });

  it("refuses to withdraw once the contest has started", async () => {
    const student = await actor();
    const contest = await createTestContest({
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + HOUR),
    });
    await testPrisma.participation.create({
      data: {
        type: "contest",
        contestId: contest.id,
        userId: student.user.id,
        status: "registered",
      },
    });
    await expectCode(
      await call(student.headers, `/api/contests/${contest.id}/registration`, "DELETE"),
      409,
      "window_closed",
    );
  });

  it("blocks participants of a running contest but not its organiser or the browser", async () => {
    const organiser = await actor("teacher");
    const student = await actor();
    const problem = await createTestProblem({
      authorId: organiser.user.id,
      visibility: "private",
    });
    const contest = await runningContest(organiser.user.id, problem.id);
    await testPrisma.participation.create({
      data: {
        type: "contest",
        contestId: contest.id,
        userId: student.user.id,
        status: "active",
      },
    });
    const problemPath = `/api/problems/${problem.id}?contestId=${contest.id}`;

    await expectCode(await call(student.headers, problemPath), 403, "contest_cli_forbidden");
    await expectCode(
      await call(student.headers, `/api/clarifications?contestId=${contest.id}`),
      403,
      "contest_cli_forbidden",
    );
    await expectCode(
      await call(student.headers, "/api/clarifications", "POST", {
        context: { type: "contest", contestId: contest.id },
        questionText: "Is the input sorted?",
      }),
      403,
      "contest_cli_forbidden",
    );

    const asManager = await call(organiser.headers, problemPath);
    expect(asManager.status).toBe(200);
    await expect(asManager.json()).resolves.toMatchObject({
      id: problem.id,
      allowedLanguages: ["python"],
    });

    const inBrowser = await call(null, problemPath, "GET", undefined, student.user);
    expect(inBrowser.status).toBe(200);
    const asked = await call(
      null,
      "/api/clarifications",
      "POST",
      {
        context: { type: "contest", contestId: contest.id },
        questionText: "Is the input sorted?",
      },
      student.user,
    );
    expect(asked.status).toBe(201);
    const question = (await asked.json()) as { id: string };

    const listed = await call(organiser.headers, `/api/clarifications?contestId=${contest.id}`);
    expect(listed.status).toBe(200);
    await expect(listed.json()).resolves.toMatchObject({
      items: [{ id: question.id, askedBy: { id: student.user.id }, state: "pending" }],
      nextCursor: null,
    });

    const answered = await call(
      organiser.headers,
      `/api/clarifications/${question.id}/answer`,
      "PUT",
      { template: "yes" },
    );
    expect(answered.status).toBe(200);
    await expect(answered.json()).resolves.toMatchObject({
      answerText: "Yes.",
      state: "answered",
      isPublic: true,
    });

    const board = await call(student.headers, `/api/contests/${contest.id}/scoreboard`);
    expect(board.status).toBe(200);
  });

  it("opens an ended contest's problems, upsolve status and scoreboard", async () => {
    const organiser = await createTestUser({ platformRole: "teacher" });
    const student = await actor();
    const outsider = await actor();
    const problem = await createTestProblem({ authorId: organiser.id, visibility: "private" });
    const other = await createTestProblem({ authorId: organiser.id });
    const contest = await createTestContest({
      createdByUserId: organiser.id,
      startsAt: new Date(Date.now() - 3 * HOUR),
      endsAt: new Date(Date.now() - HOUR),
    });
    await testPrisma.contestProblem.create({
      data: { contestId: contest.id, problemId: problem.id, ordinal: 1, points: 100 },
    });
    await testPrisma.participation.create({
      data: {
        type: "contest",
        contestId: contest.id,
        userId: student.user.id,
        status: "active",
      },
    });

    const read = await call(
      student.headers,
      `/api/problems/${problem.id}?contestId=${contest.id}`,
    );
    expect(read.status).toBe(200);
    await expectCode(
      await call(outsider.headers, `/api/problems/${problem.id}?contestId=${contest.id}`),
      404,
      "not_found",
    );
    await expectCode(
      await call(student.headers, `/api/problems/${other.id}?contestId=${contest.id}`),
      404,
      "not_found",
    );

    const upsolve = await call(student.headers, `/api/contests/${contest.id}/upsolve`);
    expect(upsolve.status).toBe(200);
    await expect(upsolve.json()).resolves.toMatchObject({
      contestId: contest.id,
      problems: [{ problemId: problem.id, letter: "A", status: "untouched" }],
    });

    const board = await call(student.headers, `/api/contests/${contest.id}/scoreboard`);
    expect(board.status).toBe(200);
    const chart = await call(student.headers, `/api/contests/${contest.id}/scoreboard/chart`);
    expect(chart.status).toBe(200);
  });

  it("hides problems and the scoreboard before the start", async () => {
    const organiser = await createTestUser({ platformRole: "teacher" });
    const student = await actor();
    const problem = await createTestProblem({ authorId: organiser.id });
    const contest = await createTestContest({
      createdByUserId: organiser.id,
      startsAt: new Date(Date.now() + HOUR),
      endsAt: new Date(Date.now() + 2 * HOUR),
    });
    await testPrisma.contestProblem.create({
      data: { contestId: contest.id, problemId: problem.id, ordinal: 1, points: 100 },
    });
    await expectCode(
      await call(student.headers, `/api/contests/${contest.id}/scoreboard`),
      403,
      "window_not_open",
    );
    await expectCode(
      await call(student.headers, `/api/problems/${problem.id}?contestId=${contest.id}`),
      404,
      "not_found",
    );
  });
});

describe("clarifications over the CLI", () => {
  async function openAssignment() {
    const teacher = await actor("teacher");
    const student = await actor();
    const outsider = await actor();
    const course = await createTestCourse({ ownerId: teacher.user.id });
    await testPrisma.courseMembership.createMany({
      data: [
        { courseId: course.id, userId: teacher.user.id, role: "teacher", status: "active" },
        { courseId: course.id, userId: student.user.id, role: "student", status: "active" },
      ],
    });
    const assignment = await testPrisma.assessment.create({
      data: {
        courseId: course.id,
        createdByUserId: teacher.user.id,
        title: "HW",
        summary: "for tests",
        status: "published",
        opensAt: new Date(Date.now() - HOUR),
        closesAt: new Date(Date.now() + HOUR),
      },
    });
    return { teacher, student, outsider, course, assignment };
  }

  it("asks, lists, answers, dismisses and deletes in an assignment", async () => {
    const { teacher, student, outsider, assignment } = await openAssignment();
    const context = { type: "assignment", assignmentId: assignment.id };

    const asked = await call(student.headers, "/api/clarifications", "POST", {
      context,
      questionText: "May I use recursion here?",
    });
    expect(asked.status).toBe(201);
    const question = (await asked.json()) as { id: string; isMine: boolean; askedBy: null };
    expect(asked.headers.get("location")).toBe(`/api/clarifications/${question.id}`);
    expect(question).toMatchObject({ isMine: true, askedBy: null, state: "pending" });

    const second = await call(student.headers, "/api/clarifications", "POST", {
      context,
      questionText: "Is the deadline extended?",
    });
    const secondId = ((await second.json()) as { id: string }).id;

    const mine = await call(student.headers, `/api/clarifications/${question.id}`);
    expect(mine.status).toBe(200);
    await expectCode(
      await call(outsider.headers, `/api/clarifications/${question.id}`),
      404,
      "not_found",
    );
    await expectCode(
      await call(outsider.headers, `/api/clarifications?assignmentId=${assignment.id}`),
      403,
      "forbidden",
    );

    await expectCode(
      await call(student.headers, `/api/clarifications/${question.id}/answer`, "PUT", {
        answerText: "Sure",
      }),
      403,
      "forbidden",
    );
    const answered = await call(
      teacher.headers,
      `/api/clarifications/${question.id}/answer`,
      "PUT",
      { answerText: "Yes, recursion is fine.", isPublic: false },
    );
    expect(answered.status).toBe(200);
    await expect(answered.json()).resolves.toMatchObject({
      state: "answered",
      isPublic: false,
      answeredBy: { id: teacher.user.id },
    });
    await expectCode(
      await call(teacher.headers, `/api/clarifications/${question.id}/answer`, "PUT", {
        answerText: "x",
        template: "no",
      }),
      400,
      "invalid_request",
    );

    await expectCode(
      await call(teacher.headers, `/api/clarifications/${question.id}`, "PATCH", {
        state: "dismissed",
      }),
      409,
      "conflict",
    );
    const dismissed = await call(teacher.headers, `/api/clarifications/${secondId}`, "PATCH", {
      state: "dismissed",
    });
    await expect(dismissed.json()).resolves.toMatchObject({ state: "dismissed" });

    const listed = await call(
      teacher.headers,
      `/api/clarifications?assignmentId=${assignment.id}`,
    );
    const list = (await listed.json()) as { items: { id: string }[] };
    expect(list.items.map((c) => c.id).sort()).toEqual([question.id, secondId].sort());

    const removed = await call(student.headers, `/api/clarifications/${question.id}`, "DELETE");
    expect(removed.status).toBe(204);
    await expectCode(
      await call(student.headers, `/api/clarifications/${question.id}`),
      404,
      "not_found",
    );
  });

  it("serves the browser with a session and rejects a query without one context", async () => {
    const { student, assignment } = await openAssignment();
    const listed = await call(
      null,
      `/api/clarifications?assignmentId=${assignment.id}`,
      "GET",
      undefined,
      student.user,
    );
    expect(listed.status).toBe(200);
    await expectCode(
      await call(null, "/api/clarifications", "GET", undefined, student.user),
      400,
      "invalid_request",
    );
  });

  it("refuses exam clarifications to a candidate's credential but serves staff", async () => {
    const { teacher, student, course } = await openAssignment();
    const exam = await createTestExam({
      courseId: course.id,
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + HOUR),
    });
    await expectCode(
      await call(student.headers, "/api/clarifications", "POST", {
        context: { type: "exam", examId: exam.id },
        questionText: "Can I use the textbook?",
      }),
      403,
      "exam_cli_forbidden",
    );
    await expectCode(
      await call(student.headers, `/api/clarifications?examId=${exam.id}`),
      403,
      "exam_cli_forbidden",
    );
    const staff = await call(teacher.headers, `/api/clarifications?examId=${exam.id}`);
    expect(staff.status).toBe(200);
  });
});
