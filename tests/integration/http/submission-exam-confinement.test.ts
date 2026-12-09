import * as examLayout from "../../../apps/web/src/routes/(app)/exams/[examId]/+layout.server";
import * as entryAttemptRoute from "../../../apps/web/src/routes/api/exams/[examId]/entry-attempt/+server";
import { describe, expect, it, vi } from "vitest";

import type { ActorContext } from "@nojv/application";
import { examDomain, feedbackDomain } from "@nojv/application";

import * as submissionStatusRoute from "../../../apps/web/src/routes/api/submissions/status/+server";
import * as submissionPendingRoute from "../../../apps/web/src/routes/api/submissions/pending/+server";
import * as submissionHistoryRoute from "../../../apps/web/src/routes/api/[...rest]/+server";
import * as submissionPointRoute from "../../../apps/web/src/routes/api/[...rest]/+server";
import * as submissionRejudgeRoute from "../../../apps/web/src/routes/api/submissions/[id]/rejudge/+server";
import * as submissionSourceRoute from "../../../apps/web/src/routes/api/[...rest]/+server";
import * as draftsRoute from "../../../apps/web/src/routes/api/drafts/+server";
import {
  createTestCourse,
  createTestExam,
  createTestProblem,
  createTestSubmission,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";
import { callRoute } from "./_harness";

vi.mock("#lib/auth.server.js", () => ({
  getAuth: () => ({
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const userId = headers.get("x-test-user-id");
        if (!userId) return null;
        const { testPrisma: prisma } = await import("../../fixtures/factories");
        const user = await prisma.user.findUnique({ where: { id: userId } });
        return user
          ? {
              session: { id: `session-${userId}`, userId, createdAt: new Date() },
              user,
            }
          : null;
      },
    },
  }),
}));

vi.mock("#lib/server/env.js", () => ({
  getWebEnv: () => ({ NODE_ENV: "development" }),
}));

function actorOf(user: {
  id: string;
  email: string;
  username: string | null;
  name: string;
  platformRole: string;
}): ActorContext {
  return {
    userId: user.id,
    email: user.email,
    username: user.username ?? user.id,
    displayName: user.name,
    platformRole: user.platformRole as ActorContext["platformRole"],
  };
}

async function createActiveExamFixture(pageLockEnabled = true) {
  const student = await createTestUser({ platformRole: "student" });
  const course = await createTestCourse();
  await testPrisma.courseMembership.create({
    data: { courseId: course.id, userId: student.id, role: "student", status: "active" },
  });
  const problem = await createTestProblem();
  const currentExam = await createTestExam({ courseId: course.id, pageLockEnabled });
  const current = await createTestSubmission({
    userId: student.id,
    problemId: problem.id,
    examId: currentExam.id,
  });
  const hidden = await createTestSubmission({ userId: student.id, problemId: problem.id });
  await testPrisma.activeExamSession.create({
    data: { userId: student.id, examId: currentExam.id },
  });
  return { current, hidden, student, currentExam, course, problem };
}

describe("exam work is denied by the domain even with page lock disabled", () => {
  it.each(["not_started", "not_enrolled", "course_archived", "not_published", "ip_binding"])(
    "denies submissions and draft reads/writes after %s",
    async (reason) => {
      const { student, currentExam, course, problem } = await createActiveExamFixture(false);
      if (reason === "not_started")
        await testPrisma.exam.update({
          where: { id: currentExam.id },
          data: { startsAt: new Date(Date.now() + 120_000) },
        });
      if (reason === "not_published")
        await testPrisma.exam.update({
          where: { id: currentExam.id },
          data: { status: "draft" },
        });
      if (reason === "course_archived")
        await testPrisma.course.update({ where: { id: course.id }, data: { archived: true } });
      if (reason === "not_enrolled")
        await testPrisma.courseMembership.updateMany({
          where: { userId: student.id, courseId: course.id },
          data: { status: "removed" },
        });
      if (reason === "ip_binding") {
        await testPrisma.exam.update({
          where: { id: currentExam.id },
          data: { ipBindingEnabled: true, ipViolationMode: "block" },
        });
        await testPrisma.participation.create({
          data: {
            type: "exam",
            userId: student.id,
            examId: currentExam.id,
            status: "active",
            ipPin: "198.51.100.1",
          },
        });
      }
      const context = { type: "exam", examId: currentExam.id };
      const body = {
        context,
        problemId: problem.id,
        language: "python",
        sourceCode: "print(1)",
      };
      const requests = [
        await callRoute({
          path: "/api/submissions",
          method: "POST",
          headers: { origin: "http://localhost:5173" },
          user: student,
          module: submissionHistoryRoute,
          body: { ...body, sampleOnly: true },
        }),
        await callRoute({
          path: "/api/drafts",
          method: "PUT",
          headers: { origin: "http://localhost:5173" },
          user: student,
          module: draftsRoute,
          body,
        }),
        await callRoute({
          path: `/api/drafts?problemId=${problem.id}&context=${encodeURIComponent(JSON.stringify(context))}`,
          user: student,
          module: draftsRoute,
        }),
      ];
      for (const response of requests) expect([403, 404]).toContain(response.status);
      expect(await testPrisma.codeDraft.count()).toBe(0);
      expect(await testPrisma.submission.count({ where: { examId: currentExam.id } })).toBe(1);
    },
    30_000,
  );
});

describe("page-lock setting at the real hooks boundary", () => {
  it("changes navigation and API access immediately without ending the exam session", async () => {
    const { student, currentExam } = await createActiveExamFixture(true);
    const session = await testPrisma.activeExamSession.findUniqueOrThrow({
      where: { userId_examId: { userId: student.id, examId: currentExam.id } },
    });
    const dashboard = () =>
      callRoute({
        path: "/dashboard",
        module: { GET: () => new Response("ok") },
        user: student,
      });
    const postsApi = () => callRoute({ path: "/api/posts/post-1", module: {}, user: student });

    expect((await dashboard()).status).toBe(307);
    expect((await postsApi()).status).toBe(403);
    expect(await testPrisma.examSessionEvent.count({ where: { sessionId: session.id } })).toBe(
      1,
    );

    await testPrisma.exam.update({
      where: { id: currentExam.id },
      data: { pageLockEnabled: false },
    });
    expect((await dashboard()).status).toBe(200);
    expect((await postsApi()).status).toBe(405);
    expect(await testPrisma.examSessionEvent.count({ where: { sessionId: session.id } })).toBe(
      1,
    );
    await expect(
      testPrisma.activeExamSession.findUniqueOrThrow({ where: { id: session.id } }),
    ).resolves.toMatchObject({ endedAt: null });

    await testPrisma.exam.update({
      where: { id: currentExam.id },
      data: { pageLockEnabled: true },
    });
    expect((await dashboard()).status).toBe(307);
    expect(await testPrisma.examSessionEvent.count({ where: { sessionId: session.id } })).toBe(
      2,
    );
  }, 30_000);

  it("keeps exam IP checks while allowing unrelated pages when page lock is off", async () => {
    const student = await createTestUser({ platformRole: "student" });
    const course = await createTestCourse();
    await testPrisma.courseMembership.create({
      data: { courseId: course.id, userId: student.id, role: "student", status: "active" },
    });
    const exam = await createTestExam({
      courseId: course.id,
      ipWhitelistEnabled: true,
      ipWhitelist: ["192.0.2.0/24"],
      pageLockEnabled: false,
    });
    await testPrisma.activeExamSession.create({
      data: { userId: student.id, examId: exam.id },
    });

    const unrelatedPage = await callRoute({
      path: "/dashboard",
      module: { GET: () => new Response("ok") },
      user: student,
    });
    expect(unrelatedPage.status).toBe(200);

    const examPage = await callRoute({
      path: `/exams/${exam.id}`,
      module: { GET: () => new Response("ok") },
      user: student,
    });
    expect(examPage.status).toBe(403);
  }, 30_000);
});

async function callSubmissionPoint(user: { id: string }, submissionId: string, method = "GET") {
  return callRoute({
    path: `/api/submissions/${submissionId}`,
    method,
    headers: { origin: "http://localhost:5173" },
    module: submissionPointRoute,
    params: { id: submissionId },
    user,
  });
}

describe("submission confinement at the real hooks/API boundary", () => {
  it("allows the current-exam point and source while returning the same 404 for hidden history", async () => {
    const { current, hidden, student } = await createActiveExamFixture();

    const currentPoint = await callSubmissionPoint(student, current.id);
    expect(currentPoint.status).toBe(200);
    await expect(currentPoint.json()).resolves.toMatchObject({ submissionId: current.id });

    const currentSource = await callRoute({
      path: `/api/submissions/${current.id}/source`,
      module: submissionSourceRoute,
      params: { id: current.id },
      user: student,
    });
    expect(currentSource.status).toBe(200);

    for (const response of [
      await callSubmissionPoint(student, hidden.id),
      await callRoute({
        path: `/api/submissions/${hidden.id}/source`,
        module: submissionSourceRoute,
        params: { id: hidden.id },
        user: student,
      }),
    ]) {
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toMatchObject({
        code: "not_found",
        message: "Submission not found.",
      });
    }
  }, 30_000);

  it("fails closed in hooks before unsupported methods and unknown nested routes reach resolve", async () => {
    const { current, student } = await createActiveExamFixture();

    for (const response of [
      await callSubmissionPoint(student, current.id, "PATCH"),
      await callRoute({
        path: `/api/submissions/${current.id}/unreviewed`,
        module: {},
        params: { id: current.id },
        user: student,
      }),
      await callRoute({
        path: `/api/submissions/${current.id}/rejudge`,
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        module: submissionRejudgeRoute,
        params: { id: current.id },
        user: student,
      }),
    ]) {
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({ code: "exam_api_scope" });
    }
  }, 30_000);
});

describe("submission detail at the real SSR loader boundary", () => {
  it("allows non-admin course staff and resolves feedback for the submitter without leaking its internal id", async () => {
    const student = await createTestUser({
      name: "Feedback Student",
      platformRole: "student",
      username: "feedback-student",
    });
    const teacher = await createTestUser({ platformRole: "teacher" });
    const ta = await createTestUser({ platformRole: "student" });
    const course = await createTestCourse();
    await testPrisma.courseMembership.createMany({
      data: [
        { courseId: course.id, userId: teacher.id, role: "teacher", status: "active" },
        { courseId: course.id, userId: ta.id, role: "ta", status: "active" },
      ],
    });
    const problem = await createTestProblem({ authorId: teacher.id });
    const assignment = await testPrisma.assessment.create({
      data: {
        courseId: course.id,
        createdByUserId: teacher.id,
        title: "Closed staff detail assignment",
        summary: "closed",
        status: "published",
        opensAt: new Date(Date.now() - 7_200_000),
        closesAt: new Date(Date.now() - 3_600_000),
      },
    });
    const submission = await createTestSubmission({
      userId: student.id,
      problemId: problem.id,
      courseId: course.id,
      assessmentId: assignment.id,
    });
    const membership = await testPrisma.courseMembership.create({
      data: { courseId: course.id, userId: student.id, role: "student", status: "active" },
    });
    await testPrisma.assessmentProblem.create({
      data: { assessmentId: assignment.id, problemId: problem.id, ordinal: 1, points: 100 },
    });
    await feedbackDomain.upsertFeedback(actorOf(teacher), {
      context: { type: "assignment", assignmentId: assignment.id },
      input: {
        courseMembershipId: membership.id,
        problemId: problem.id,
        comment: "Student feedback",
      },
    });
    const { load } =
      await import("../../../apps/web/src/routes/(app)/submissions/[submissionId]/+page.server");

    for (const staff of [teacher, ta]) {
      const page = (await load({
        depends: vi.fn(),
        locals: { sessionUser: staff, adminAccessActive: false },
        params: { submissionId: submission.id },
      } as never)) as {
        submission: Record<string, unknown> & { id: string; viewerIsStaff: boolean };
        feedback: string | null;
      };

      expect(page.submission).toMatchObject({ id: submission.id, viewerIsStaff: true });
      expect(page.feedback).toBe("Student feedback");
      expect(page.submission).not.toHaveProperty("feedbackStudentUserId");
      expect(JSON.stringify(page)).not.toContain(student.id);
      expect(JSON.stringify(page)).not.toContain(membership.id);
    }
  }, 30_000);

  it("keeps the SSR denial generic for a non-staff non-owner", async () => {
    const owner = await createTestUser();
    const outsider = await createTestUser();
    const problem = await createTestProblem();
    const submission = await createTestSubmission({ userId: owner.id, problemId: problem.id });
    const { load } =
      await import("../../../apps/web/src/routes/(app)/submissions/[submissionId]/+page.server");

    await expect(
      load({
        depends: vi.fn(),
        locals: { sessionUser: outsider, adminAccessActive: false },
        params: { submissionId: submission.id },
      } as never),
    ).rejects.toMatchObject({ status: 404, body: { message: "Submission not found." } });
  }, 30_000);
});

describe("unified tracking at the real hooks/API boundary", () => {
  it("filters admin history by user across pages without matching problem titles or IPs", async () => {
    const admin = await createTestUser({ platformRole: "admin" });
    const student = await createTestUser({
      username: "userfilter_alice",
      name: "Alice Example",
    });
    const unrelated = await createTestUser({ username: "userfilter_bob", name: "Bob Example" });
    const problem = await createTestProblem({ title: "userfilter_alice practice" });
    const read = async (query: URLSearchParams) => {
      const url = new URL(`http://localhost:5173/api/submissions/history?${query}`);
      return submissionHistoryRoute.fallback({
        url,
        request: new Request(url),
        locals: { sessionUser: admin, adminAccessActive: true, requestId: "user-filter-test" },
      } as never);
    };
    const createdAt = new Date(Date.now() - 60_000);
    await testPrisma.submission.createMany({
      data: [
        ...Array.from({ length: 51 }, () => ({
          userId: student.id,
          problemId: problem.id,
          language: "python" as const,
          status: "pending_upload" as const,
          createdAt,
        })),
        ...Array.from({ length: 61 }, () => ({
          userId: unrelated.id,
          problemId: problem.id,
          language: "python" as const,
          status: "pending_upload" as const,
          ipAddress: "userfilter_alice",
        })),
      ],
    });
    const firstResponse = await read(
      new URLSearchParams({ userSearch: "  USERFILTER_ALICE  " }),
    );
    expect(firstResponse.status).toBe(200);
    const first = (await firstResponse.json()) as {
      items: { id: string; user: { username: string } }[];
      snapshot: string;
      totalCount: number;
      totalPages: number;
    };
    expect(first).toMatchObject({ totalCount: 51, totalPages: 2 });
    expect(first.items).toHaveLength(50);
    expect(first.items.every((row) => row.user.username === student.username)).toBe(true);
    const secondResponse = await read(
      new URLSearchParams({
        userSearch: "USERFILTER_ALICE",
        page: "2",
        snapshot: first.snapshot,
      }),
    );
    expect(secondResponse.status).toBe(200);
    const second = (await secondResponse.json()) as {
      items: { id: string }[];
      totalCount: number;
    };
    expect(second.items).toHaveLength(1);
    expect(second.totalCount).toBe(51);
    expect(new Set([...first.items, ...second.items].map((row) => row.id)).size).toBe(51);

    const byName = await read(new URLSearchParams({ userSearch: "aLiCe ExAmPlE" }));
    expect(byName.status).toBe(200);
    await expect(byName.json()).resolves.toMatchObject({ totalCount: 51 });
    const changedScope = await read(
      new URLSearchParams({ userSearch: "userfilter_bob", snapshot: first.snapshot }),
    );
    expect(changedScope.status).toBe(400);
    await expect(changedScope.json()).resolves.toMatchObject({
      message: "Invalid submission snapshot.",
    });

    const missing = await read(new URLSearchParams({ userSearch: "not-a-user" }));
    await expect(missing.json()).resolves.toMatchObject({ items: [], totalCount: 0 });
    const cleared = await read(new URLSearchParams({ userSearch: "   " }));
    await expect(cleared.json()).resolves.toMatchObject({ totalCount: 112 });
  }, 30_000);

  it("keeps user-search requests within non-admin history scope and rejects oversized input", async () => {
    const student = await createTestUser({
      username: "userfilter_owner",
      name: "Owner Example",
    });
    const other = await createTestUser({ username: "userfilter_other", name: "Other Example" });
    const inactiveAdmin = await createTestUser({ platformRole: "admin" });
    const problem = await createTestProblem();
    const own = await createTestSubmission({ userId: student.id, problemId: problem.id });
    await createTestSubmission({ userId: other.id, problemId: problem.id });
    for (const user of [student, inactiveAdmin]) {
      const response = await callRoute({
        path: "/api/submissions/history?userSearch=userfilter_other",
        module: submissionHistoryRoute,
        user,
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ items: [], totalCount: 0 });
    }
    const ownResponse = await callRoute({
      path: "/api/submissions/history?userSearch=OWNER",
      module: submissionHistoryRoute,
      user: student,
    });
    expect(ownResponse.status).toBe(200);
    await expect(ownResponse.json()).resolves.toMatchObject({
      items: [{ id: own.id, user: null }],
      totalCount: 1,
    });
    for (const field of ["userSearch", "ipSearch"]) {
      const oversized = await callRoute({
        path: `/api/submissions/history?${field}=${"x".repeat(201)}`,
        module: submissionHistoryRoute,
        user: student,
      });
      expect(oversized.status).toBe(400);
    }
  }, 30_000);

  it.each(["assignment", "exam"] as const)(
    "combines user and IP filters within %s history and clears each independently",
    async (kind) => {
      const teacher = await createTestUser({ platformRole: "teacher" });
      const student = await createTestUser({
        username: "ipfilter_alice",
        name: "Alice 203.0.113",
      });
      const other = await createTestUser({ username: "ipfilter_bob", name: "Bob Example" });
      const course = await createTestCourse({ ownerId: teacher.id });
      await testPrisma.courseMembership.create({
        data: { courseId: course.id, userId: teacher.id, role: "teacher", status: "active" },
      });
      const context =
        kind === "exam"
          ? await createTestExam({ courseId: course.id })
          : await testPrisma.assessment.create({
              data: {
                courseId: course.id,
                createdByUserId: teacher.id,
                title: "Scoped user and IP filters",
                summary: "Fixture",
                status: "published",
                opensAt: new Date(Date.now() - 3_600_000),
                closesAt: new Date(Date.now() + 3_600_000),
              },
            });
      const problem = await createTestProblem({ title: "203.0.113 practice" });
      const contextFields =
        kind === "exam"
          ? { examId: context.id }
          : { assessmentId: context.id, courseId: course.id };
      const rows = [
        { id: `${kind}_alice_v6`, userId: student.id, ipAddress: "2001:DB8::1" },
        { id: `${kind}_alice_v4`, userId: student.id, ipAddress: "198.51.100.2" },
        { id: `${kind}_alice_unknown`, userId: student.id, ipAddress: null },
        { id: `${kind}_bob_v6`, userId: other.id, ipAddress: "2001:DB8::2" },
      ];
      await testPrisma.submission.createMany({
        data: rows.map((row) => ({
          ...row,
          ...contextFields,
          problemId: problem.id,
          language: "python" as const,
          status: "pending_upload" as const,
        })),
      });
      await testPrisma.submission.create({
        data: {
          userId: student.id,
          problemId: problem.id,
          language: "python",
          status: "pending_upload",
          ipAddress: "2001:DB8::1",
        },
      });
      const read = async (filters: Record<string, string>, user = teacher) =>
        callRoute({
          path: `/api/submissions/history?${new URLSearchParams({ context: kind, id: context.id, ...filters })}`,
          module: submissionHistoryRoute,
          user,
        });
      const combinedResponse = await read({ userSearch: "ALICE", ipSearch: " db8 " });
      expect(combinedResponse.status).toBe(200);
      const combined = (await combinedResponse.json()) as {
        items: { id: string }[];
        totalCount: number;
        snapshot: string;
      };
      expect(combined).toMatchObject({ items: [{ id: `${kind}_alice_v6` }], totalCount: 1 });

      const userOnly = await read({ userSearch: "ALICE", ipSearch: "  " });
      expect(userOnly.status).toBe(200);
      await expect(userOnly.json()).resolves.toMatchObject({ totalCount: 3 });
      const ipOnly = await read({ userSearch: "  ", ipSearch: "db8" });
      expect(ipOnly.status).toBe(200);
      await expect(ipOnly.json()).resolves.toMatchObject({ totalCount: 2 });
      const falseMatch = await read({ ipSearch: "203.0.113" });
      await expect(falseMatch.json()).resolves.toMatchObject({ items: [], totalCount: 0 });
      const changedIp = await read({
        userSearch: "ALICE",
        ipSearch: "198.51",
        snapshot: combined.snapshot,
      });
      expect(changedIp.status).toBe(400);
      await expect(changedIp.json()).resolves.toMatchObject({
        message: "Invalid submission snapshot.",
      });
      const denied = await read({ userSearch: "ALICE", ipSearch: "db8" }, student);
      expect(denied.status).toBe(403);
    },
    30_000,
  );

  it("returns current-exam states while making private, cross-user and absent IDs indistinguishable", async () => {
    const { current, hidden, student, currentExam, problem } = await createActiveExamFixture();
    const other = await createTestUser();
    const privateRow = await createTestSubmission({
      userId: other.id,
      problemId: problem.id,
      examId: currentExam.id,
      status: "running",
    });
    await testPrisma.submission.update({
      where: { id: current.id },
      data: { status: "running" },
    });
    const requested = [current.id, hidden.id, privateRow.id, "missing"];
    const response = await callRoute({
      path: `/api/submissions/status?ids=${requested.join(",")}`,
      module: submissionStatusRoute,
      user: student,
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      items: {
        submissionId: string;
        result: unknown;
        status: string;
        judgeGeneration: number;
        updatedAt: string;
      }[];
      unavailableIds: string[];
    };
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]).toMatchObject({
      submissionId: current.id,
      status: "running",
      result: null,
    });
    expect(payload.items[0]?.judgeGeneration).toBeTypeOf("number");
    expect(Number.isFinite(Date.parse(payload.items[0]!.updatedAt))).toBe(true);
    expect(payload.unavailableIds).toEqual([hidden.id, privateRow.id, "missing"]);
    const pending = await callRoute({
      path: "/api/submissions/pending",
      module: submissionPendingRoute,
      user: student,
    });
    expect(pending.status).toBe(200);
    await expect(pending.json()).resolves.toMatchObject({
      items: [{ submissionId: current.id, status: "running", result: null }],
      nextCursor: null,
    });
  }, 30_000);

  it("serves every snapshot page beyond 150 tied rows and reports arrivals without shifting older pages", async () => {
    const student = await createTestUser();
    const problem = await createTestProblem();
    const createdAt = new Date(Date.now() - 60_000);
    const expected = Array.from(
      { length: 151 },
      (_, index) => `http_history_${String(index).padStart(3, "0")}`,
    ).reverse();
    for (const id of expected)
      await createTestSubmission({ id, userId: student.id, problemId: problem.id, createdAt });
    type Page = {
      items: { id: string }[];
      snapshot: string;
      page: number;
      totalCount: number;
      totalPages: number;
      newCount: number;
    };
    const read = async (page: number, snapshot?: string): Promise<Page> => {
      const query = new URLSearchParams({ page: String(page) });
      if (snapshot) query.set("snapshot", snapshot);
      const response = await callRoute({
        path: `/api/submissions/history?${query}`,
        module: submissionHistoryRoute,
        user: student,
      });
      expect(response.status).toBe(200);
      return (await response.json()) as Page;
    };
    const first = await read(1);
    expect(first).toMatchObject({ totalCount: 151, totalPages: 4, newCount: 0 });
    await createTestSubmission({
      id: "zz_http_arrival",
      userId: student.id,
      problemId: problem.id,
      createdAt,
    });
    const ids = first.items.map((row) => row.id);
    for (let page = 2; page <= 4; page += 1) {
      const result = await read(page, first.snapshot);
      expect(result).toMatchObject({
        page,
        snapshot: first.snapshot,
        totalCount: 151,
        newCount: 1,
      });
      ids.push(...result.items.map((row) => row.id));
    }
    expect(ids).toEqual(expected);
    const latest = await read(1);
    expect(latest).toMatchObject({ totalCount: 152, newCount: 0 });
    expect(latest.items[0]?.id).toBe("zz_http_arrival");
  }, 30_000);

  it("rejects a workspace cursor from another problem through the route", async () => {
    const { current, student, currentExam } = await createActiveExamFixture();
    const problemB = await createTestProblem();
    const outside = await createTestSubmission({
      userId: student.id,
      problemId: problemB.id,
      examId: currentExam.id,
    });
    const query = new URLSearchParams({
      problemId: current.problemId,
      "context[type]": "exam",
      "context[examId]": currentExam.id,
      cursor: outside.id,
    });
    const response = await callRoute({
      path: `/api/submissions?${query}`,
      module: submissionHistoryRoute,
      user: student,
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      message: "Invalid submission cursor.",
    });
  }, 30_000);

  it("enforces batch size and authentication before exposing any submission data", async () => {
    const { student } = await createActiveExamFixture();
    const excessive = Array.from({ length: 101 }, (_, index) => `submission_${index}`);
    const response = await callRoute({
      path: `/api/submissions/status?ids=${excessive.join(",")}`,
      module: submissionStatusRoute,
      user: student,
    });
    expect(response.status).toBe(400);
    const anonymous = await callRoute({
      path: "/api/submissions/pending",
      module: submissionPendingRoute,
    });
    expect(anonymous.status).toBe(401);
  }, 30_000);

  it("rechecks private reference access after staff membership is revoked", async () => {
    const owner = await createTestUser({ platformRole: "teacher" });
    const reader = await createTestUser({ platformRole: "student" });
    const course = await createTestCourse({ ownerId: owner.id });
    const membership = await testPrisma.courseMembership.create({
      data: { courseId: course.id, userId: reader.id, role: "ta", status: "active" },
    });
    const problem = await createTestProblem({ authorId: owner.id, visibility: "private" });
    await testPrisma.courseProblem.create({
      data: { courseId: course.id, problemId: problem.id },
    });
    const reference = await createTestSubmission({
      userId: reader.id,
      problemId: problem.id,
      isReferenceSolution: true,
      status: "queued",
    });
    const query = `/api/submissions/status?ids=${reference.id}`;
    const permitted = await callRoute({
      path: query,
      module: submissionStatusRoute,
      user: reader,
    });
    expect(permitted.status).toBe(200);
    await expect(permitted.json()).resolves.toMatchObject({
      items: [{ submissionId: reference.id, status: "queued", result: null }],
      unavailableIds: [],
    });
    await testPrisma.courseMembership.update({
      where: { id: membership.id },
      data: { status: "removed" },
    });
    const revoked = await callRoute({
      path: query,
      module: submissionStatusRoute,
      user: reader,
    });
    expect(revoked.status).toBe(200);
    await expect(revoked.json()).resolves.toEqual({
      items: [],
      unavailableIds: [reference.id],
    });
    const pending = await callRoute({
      path: "/api/submissions/pending",
      module: submissionPendingRoute,
      user: reader,
    });
    expect(pending.status).toBe(200);
    await expect(pending.json()).resolves.toEqual({ items: [], nextCursor: null });
  }, 30_000);
});

describe("exam entry IP audit", () => {
  it.each(["block", "notify"] as const)(
    "keeps background traffic out of the audit in %s mode",
    async (mode) => {
      const { student, currentExam } = await createActiveExamFixture();
      await testPrisma.exam.update({
        where: { id: currentExam.id },
        data: {
          ipWhitelistEnabled: true,
          ipWhitelist: ["192.0.2.0/24"],
          ipViolationMode: mode,
        },
      });
      const auditWhere = { examId: currentExam.id, userId: student.id };
      const page = `/exams/${currentExam.id}`;
      const backgroundRequests = [
        { path: "/api/notifications/stream" },
        { path: "/api/submissions/pending" },
        { path: "/api/drafts", method: "PUT" },
        { path: page, isDataRequest: true },
        { path: page },
        { path: page, headers: { "sec-purpose": "prefetch" } },
      ];
      async function background() {
        for (const request of backgroundRequests) {
          const response = await callRoute({
            ...request,
            headers: { origin: "http://localhost:5173", ...request.headers },
            user: student,
            module: {
              GET: () => new Response(null, { status: 204 }),
              PUT: () => new Response(null, { status: 204 }),
            },
          });
          expect(response.status).toBe(
            mode === "block"
              ? "isDataRequest" in request && request.isDataRequest
                ? 303
                : 403
              : 204,
          );
        }
      }
      await background();
      expect(await testPrisma.ipViolationLog.count({ where: auditWhere })).toBe(0);

      const document = await callRoute({
        path: page,
        headers: { "sec-fetch-user": "?1" },
        user: student,
        module: { GET: () => new Response(null, { status: 204 }) },
      });
      expect(document.status).toBe(mode === "block" ? 403 : 204);
      expect(await testPrisma.ipViolationLog.count({ where: auditWhere })).toBe(1);
      await testPrisma.ipViolationLog.updateMany({
        where: auditWhere,
        data: { createdAt: new Date(Date.now() - 120_000) },
      });
      await background();
      expect(await testPrisma.ipViolationLog.count({ where: auditWhere })).toBe(1);

      const navigation = await callRoute({
        path: `/api/exams/${currentExam.id}/entry-attempt`,
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        module: entryAttemptRoute,
        params: { examId: currentExam.id },
        user: student,
      });
      expect(navigation.status).toBe(mode === "block" ? 403 : 204);
      expect(await testPrisma.ipViolationLog.count({ where: auditWhere })).toBe(2);
    },
    30_000,
  );

  it("records a denied entry before a session exists, without creating a session", async () => {
    const student = await createTestUser();
    const course = await createTestCourse();
    await testPrisma.courseMembership.create({
      data: { courseId: course.id, userId: student.id, role: "student", status: "active" },
    });
    const exam = await createTestExam({
      courseId: course.id,
      ipWhitelistEnabled: true,
      ipWhitelist: ["192.0.2.0/24"],
    });
    await expect(
      examDomain.session.startSessionWithGate(actorOf(student), {
        examId: exam.id,
        ip: "198.51.100.1",
      }),
    ).rejects.toThrow("Exam entry blocked");
    expect(await testPrisma.ipViolationLog.count({ where: { examId: exam.id } })).toBe(1);
    expect(await testPrisma.activeExamSession.count({ where: { examId: exam.id } })).toBe(0);
  });

  it("records document entry but not a data preload before a session exists", async () => {
    const student = await createTestUser();
    const course = await createTestCourse();
    await testPrisma.courseMembership.create({
      data: { courseId: course.id, userId: student.id, role: "student", status: "active" },
    });
    const exam = await createTestExam({
      courseId: course.id,
      ipWhitelistEnabled: true,
      ipWhitelist: ["192.0.2.0/24"],
    });
    const request = (isDataRequest: boolean) =>
      callRoute({
        path: `/exams/${exam.id}`,
        params: { examId: exam.id },
        user: student,
        isDataRequest,
        headers: { "sec-fetch-user": "?1" },
        module: {
          GET: async (event: Parameters<typeof examLayout.load>[0]) => {
            await examLayout.load(event);
            return new Response(null, { status: 204 });
          },
        },
      });
    expect((await request(true)).status).toBe(303);
    expect(await testPrisma.ipViolationLog.count({ where: { examId: exam.id } })).toBe(0);
    expect((await request(false)).status).toBe(403);
    expect(await testPrisma.ipViolationLog.count({ where: { examId: exam.id } })).toBe(1);
  });

  it("audits client navigation before entry and excludes staff", async () => {
    const student = await createTestUser();
    const teacher = await createTestUser({ platformRole: "teacher" });
    const course = await createTestCourse({ ownerId: teacher.id });
    await testPrisma.courseMembership.createMany({
      data: [
        { courseId: course.id, userId: student.id, role: "student", status: "active" },
        { courseId: course.id, userId: teacher.id, role: "teacher", status: "active" },
      ],
    });
    const exam = await createTestExam({
      courseId: course.id,
      ipWhitelistEnabled: true,
      ipWhitelist: ["192.0.2.0/24"],
    });
    const request = (user: { id: string } | null, ip = "198.51.100.1") =>
      callRoute({
        path: `/api/exams/${exam.id}/entry-attempt`,
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        module: entryAttemptRoute,
        params: { examId: exam.id },
        user,
        ip,
      });
    expect((await request(null)).status).toBe(401);
    expect((await request(teacher)).status).toBe(204);
    expect((await request(student, "192.0.2.1")).status).toBe(204);
    expect(await testPrisma.ipViolationLog.count({ where: { examId: exam.id } })).toBe(0);
    expect((await request(student)).status).toBe(403);
    expect(await testPrisma.ipViolationLog.count({ where: { examId: exam.id } })).toBe(1);
    expect(await testPrisma.activeExamSession.count({ where: { examId: exam.id } })).toBe(0);
  });
});
