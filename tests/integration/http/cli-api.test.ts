import { describe, expect, it, vi } from "vitest";

import { apiTokenDomain } from "@nojv/application";
import { UNRELEASED_CLIENT_VERSION } from "@nojv/core/api";

import {
  createTestContest,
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
        const { testPrisma } = await import("../../fixtures/factories");
        const user = await testPrisma.user.findUnique({ where: { id: userId } });
        return user ? { session: { id: "test-session", userId }, user } : null;
      },
    },
  }),
}));

const catchAll = await import("../../../apps/web/src/routes/api/[...rest]/+server");

async function credential(userId: string) {
  const { token } = await apiTokenDomain.createApiToken({
    expiresInDays: 30,
    name: "integration",
    userId,
  });
  return token;
}

function cli(token: string, client = "cli/0.1.0") {
  return { authorization: `Bearer ${token}`, "x-nojv-client": client };
}

describe("CLI credentials on /api", () => {
  it("serves /me and records the client", async () => {
    const user = await createTestUser({ username: "cli_me" });
    const token = await credential(user.id);
    const res = await callRoute({ path: "/api/me", module: catchAll, headers: cli(token) });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ id: user.id, username: "cli_me" });
    await vi.waitFor(async () => {
      const row = await testPrisma.apiToken.findFirstOrThrow({ where: { userId: user.id } });
      expect(row.lastUsedClient).toBe("cli/0.1.0");
    });
  }, 30_000);

  it("refuses a missing client header, an old client and a web-only operation", async () => {
    const user = await createTestUser();
    const token = await credential(user.id);

    const missing = await callRoute({
      path: "/api/me",
      module: catchAll,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(missing.status).toBe(400);
    expect(missing.headers.get("content-type")).toBe("application/problem+json");
    await expect(missing.json()).resolves.toMatchObject({ code: "client_required" });

    const old = await callRoute({
      path: "/api/me",
      module: catchAll,
      headers: cli(token, "cli/0.0.1"),
    });
    expect(old.status).toBe(426);
    await expect(old.json()).resolves.toMatchObject({ code: "upgrade_required" });

    const fromSource = await callRoute({
      path: "/api/me",
      module: catchAll,
      headers: cli(token, `cli/${UNRELEASED_CLIENT_VERSION}`),
    });
    expect(fromSource.status).toBe(200);

    const webOnly = await callRoute({
      path: "/api/submissions/pending",
      module: catchAll,
      headers: cli(token),
    });
    expect(webOnly.status).toBe(403);
    await expect(webOnly.json()).resolves.toMatchObject({ code: "credential_not_accepted" });
  }, 30_000);

  it("answers 401 with a Bearer challenge for an unknown credential", async () => {
    const res = await callRoute({
      path: "/api/me",
      module: catchAll,
      headers: cli("nojv_live_abcdefgh.abcdefghijklmnopqrstuvwxyz012345"),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
  }, 30_000);

  it("returns problem details with a stable code for unknown resources", async () => {
    const user = await createTestUser();
    const token = await credential(user.id);
    const res = await callRoute({
      path: "/api/submissions/sub_missing",
      module: catchAll,
      headers: cli(token),
    });
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({ code: "not_found", status: 404 });
  }, 30_000);

  it("blocks exam and running-contest submissions from the CLI", async () => {
    const user = await createTestUser();
    const problem = await createTestProblem();
    const token = await credential(user.id);
    const contest = await createTestContest({
      id: `cli-running-${Date.now()}`,
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 3_600_000),
    });
    const submit = (context: unknown) =>
      callRoute({
        path: "/api/submissions",
        method: "POST",
        module: catchAll,
        headers: cli(token),
        body: { context, problemId: problem.id, language: "python", sourceCode: "print(1)" },
      });

    const exam = await submit({ type: "exam", examId: "exam_x" });
    expect(exam.status).toBe(403);
    await expect(exam.json()).resolves.toMatchObject({ code: "exam_cli_forbidden" });

    const running = await submit({ type: "contest", contestId: contest.id });
    expect(running.status).toBe(403);
    await expect(running.json()).resolves.toMatchObject({ code: "contest_cli_forbidden" });
  }, 30_000);

  it("keeps the caller's exam submissions out of credential listings", async () => {
    const user = await createTestUser();
    const course = await createTestCourse();
    const exam = await createTestExam({ courseId: course.id });
    const practice = await createTestSubmission({ userId: user.id });
    const examRow = await createTestSubmission({ userId: user.id, examId: exam.id });
    const token = await credential(user.id);

    const history = await callRoute({
      path: "/api/submissions/history?contextType=exam",
      module: catchAll,
      headers: cli(token),
    });
    expect(history.status).toBe(403);
    await expect(history.json()).resolves.toMatchObject({ code: "exam_cli_forbidden" });

    const unfiltered = await callRoute({
      path: "/api/submissions/history",
      module: catchAll,
      headers: cli(token),
    });
    expect(unfiltered.status).toBe(200);
    const historyIds = ((await unfiltered.json()) as { items: { id: string }[] }).items.map(
      (item) => item.id,
    );
    expect(historyIds).toContain(practice.id);
    expect(historyIds).not.toContain(examRow.id);

    const list = await callRoute({
      path: "/api/submissions",
      module: catchAll,
      headers: cli(token),
    });
    expect(list.status).toBe(200);
    const ids = ((await list.json()) as { items: { id: string }[] }).items.map(
      (item) => item.id,
    );
    expect(ids).toContain(practice.id);
    expect(ids).not.toContain(examRow.id);
  }, 30_000);
});

describe("device authorization", () => {
  it("issues a credential once the user approves the code", async () => {
    const user = await createTestUser();
    const anonymous = { "x-nojv-client": "cli/0.1.0" };
    const start = await callRoute({
      path: "/api/device-authorizations",
      method: "POST",
      module: catchAll,
      headers: anonymous,
      body: { clientName: "nojv CLI on test" },
    });
    expect(start.status).toBe(201);
    const grant = (await start.json()) as {
      deviceCode: string;
      userCode: string;
      interval: number;
    };
    expect(grant.userCode).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);

    const poll = () =>
      callRoute({
        path: "/api/device-authorizations/token",
        method: "POST",
        module: catchAll,
        headers: anonymous,
        body: { deviceCode: grant.deviceCode },
      });

    const pending = await poll();
    expect(pending.status).toBe(400);
    await expect(pending.json()).resolves.toMatchObject({ code: "authorization_pending" });

    const tooFast = await poll();
    await expect(tooFast.json()).resolves.toMatchObject({ code: "slow_down" });

    await apiTokenDomain.decideDeviceAuthorization({
      approve: true,
      userCode: grant.userCode,
      userId: user.id,
    });
    await testPrisma.deviceAuthorization.updateMany({ data: { lastPolledAt: null } });

    const issued = await poll();
    expect(issued.status).toBe(200);
    const body = (await issued.json()) as { accessToken: string; tokenType: string };
    expect(body.tokenType).toBe("Bearer");

    const me = await callRoute({
      path: "/api/me",
      module: catchAll,
      headers: cli(body.accessToken),
    });
    expect(me.status).toBe(200);

    await testPrisma.deviceAuthorization.updateMany({ data: { lastPolledAt: null } });
    const again = await poll();
    expect(again.status).toBe(400);
    await expect(again.json()).resolves.toMatchObject({ code: "invalid_grant" });
  }, 30_000);
});
