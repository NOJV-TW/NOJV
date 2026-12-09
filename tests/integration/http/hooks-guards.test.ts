import type { RequestHandler } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";
import { examSignInRateLimiter } from "#lib/server/shared/rate-limiter.js";

import { createTestProblem, createTestUser, testPrisma } from "../../fixtures/factories";
import { callRoute } from "./_harness";

const {
  resolveAdminAccessSpy,
  authConsumeSpy,
  signInConsumeSpy,
  examSignInConsumeSpy,
  signOutSpy,
  apiTokenConsumeSpy,
  verifyTokenSpy,
} = vi.hoisted(() => ({
  resolveAdminAccessSpy: vi.fn(),
  authConsumeSpy: vi.fn(),
  signInConsumeSpy: vi.fn(),
  examSignInConsumeSpy: vi.fn(),
  signOutSpy: vi.fn(),
  apiTokenConsumeSpy: vi.fn(),
  verifyTokenSpy: vi.fn(),
}));

vi.mock("#lib/server/shared/rate-limiter.js", async () => {
  const actual = await vi.importActual<typeof import("#lib/server/shared/rate-limiter.js")>(
    "#lib/server/shared/rate-limiter.js",
  );
  return {
    ...actual,
    authRateLimiter: { ...actual.authRateLimiter, consume: authConsumeSpy },
    apiTokenAuthRateLimiter: { ...actual.apiTokenAuthRateLimiter, consume: apiTokenConsumeSpy },
    signInRateLimiter: { ...actual.signInRateLimiter, consume: signInConsumeSpy },
    examSignInRateLimiter: { ...actual.examSignInRateLimiter, consume: examSignInConsumeSpy },
  };
});

vi.mock("@nojv/application", async () => {
  const actual = await vi.importActual<typeof import("@nojv/application")>("@nojv/application");
  resolveAdminAccessSpy.mockImplementation(actual.resolveAdminAccess);
  verifyTokenSpy.mockImplementation(actual.apiTokenDomain.verifyApiToken);
  return {
    ...actual,
    resolveAdminAccess: resolveAdminAccessSpy,
    apiTokenDomain: { ...actual.apiTokenDomain, verifyApiToken: verifyTokenSpy },
  };
});

vi.mock("#lib/auth.server.js", () => ({
  getAuth: () => ({
    api: {
      signOut: signOutSpy,
      getSession: async ({ headers }: { headers: Headers }) => {
        const userId = headers.get("x-test-user-id");
        if (!userId) return null;
        const { testPrisma } = await import("../../fixtures/factories");
        const user = await testPrisma.user.findUnique({ where: { id: userId } });
        const createdAt = headers.get("x-test-session-created-at");
        return user
          ? {
              session: {
                id: "test-session",
                userId,
                createdAt: createdAt ? new Date(createdAt) : new Date(),
              },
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

const NO_RESOLVE = {};
const inspectAdminMode: RequestHandler = (event) =>
  new Response(JSON.stringify({ active: event.locals.adminAccessActive }));

describe("multipart replacements at the shared problem storage limit", () => {
  it.each(["checker", "interactor"] as const)(
    "allows same-size and shrinking %s replacements but rejects growth",
    async (kind) => {
      const { problemDomain } = await import("@nojv/application");
      const author = await createTestUser({ platformRole: "teacher" });
      const problem = await createTestProblem({
        authorId: author.id,
        type: "multi_file",
        status: "draft",
        visibility: "private",
        imageInventoryComplete: true,
      });
      const actor = {
        userId: author.id,
        username: author.username,
        platformRole: author.platformRole,
      };
      const save =
        kind === "checker"
          ? problemDomain.setProblemChecker
          : problemDomain.setProblemInteractor;
      await save(actor, problem.id, { language: "python", content: "123456" });
      const { activeStorageBytes } = await testPrisma.problem.findUniqueOrThrow({
        where: { id: problem.id },
      });
      await testPrisma.uploadedImage.create({
        data: {
          problemId: problem.id,
          kind: "problem",
          key: `quota/${problem.id}`,
          size: 50 * 1024 * 1024 - activeStorageBytes,
          sha256: "a".repeat(64),
          contentType: "image/png",
          ready: true,
        },
      });
      const module =
        kind === "checker"
          ? await import("../../../apps/web/src/routes/api/problems/[id]/checker/+server")
          : await import("../../../apps/web/src/routes/api/problems/[id]/interactor/+server");
      for (const [content, expectedStatus] of [
        ["abcdef", 200],
        ["abcd", 200],
        ["abcdefg", 409],
      ] as const) {
        const formData = new FormData();
        formData.set("file", new File([content], "main.py"));
        formData.set("language", "python");
        formData.set("path", "main.py");
        formData.set("visibility", "editable");
        const response = await callRoute({
          path: `/api/problems/${problem.id}/${kind}`,
          method: "POST",
          headers: { origin: "http://localhost:5173" },
          module,
          params: { id: problem.id },
          user: author,
          formData,
        });
        expect(response.status, await response.text()).toBe(expectedStatus);
      }
      expect((await problemDomain.getProblemStorageUsage(problem.id)).used).toBe(
        50 * 1024 * 1024 - 2,
      );
    },
    30_000,
  );
});

beforeEach(() => {
  resolveAdminAccessSpy.mockClear();
  authConsumeSpy.mockReset().mockResolvedValue("allowed");
  apiTokenConsumeSpy.mockReset().mockResolvedValue("allowed");
  verifyTokenSpy.mockClear();
  signInConsumeSpy.mockReset().mockResolvedValue("allowed");
  examSignInConsumeSpy.mockReset().mockResolvedValue("allowed");
  signOutSpy.mockReset().mockResolvedValue({
    headers: new Headers({
      "set-cookie": "__Secure-better-auth.session_token=; Max-Age=0; Path=/; HttpOnly; Secure",
    }),
  });
});

describe("hooks.server guard chain (request-layer redirects)", () => {
  it.each([
    ["limited", 429],
    ["unavailable", 503],
  ] as const)(
    "rejects bearer authentication before database work when limiting is %s",
    async (state, status) => {
      apiTokenConsumeSpy.mockResolvedValue(state);
      const handler = vi.fn();
      const response = await callRoute({
        path: "/api/submissions",
        module: { GET: handler },
        headers: {
          authorization: "Bearer nojv_live_abcdefgh.abcdefghijklmnopqrstuvwxyz012345",
          "x-nojv-client": "cli/0.1.0",
        },
      });
      expect(response.status).toBe(status);
      expect(verifyTokenSpy).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it("rejects an oversized exam sign-in body before JSON parsing or dispatch", async () => {
    const handler = vi.fn();
    const response = await callRoute({
      path: "/api/auth/sign-in/exam-password",
      method: "POST",
      headers: { origin: "http://localhost:5173" },
      body: { username: "student", padding: "x".repeat(64 * 1024) },
      module: { POST: handler },
    });
    expect(response.status).toBe(413);
    expect(examSignInConsumeSpy).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(["get-session", "list-sessions", "update-user", "change-password"])(
    "rejects a disabled principal before Better Auth %s",
    async (endpoint) => {
      const user = await createTestUser({ username: "disabled_auth", disabled: true });
      const handler = vi.fn();
      const response = await callRoute({
        path: `/api/auth/${endpoint}`,
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        user,
        module: { POST: handler },
      });
      expect(response.status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
      expect(signOutSpy).toHaveBeenCalledOnce();
      expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    },
  );
  it("returns 429 when the general authentication quota is exhausted", async () => {
    authConsumeSpy.mockResolvedValue("limited");
    const handler = vi.fn().mockResolvedValue(new Response(null, { status: 302 }));
    const res = await callRoute({
      path: "/api/auth/callback/github",
      module: { GET: handler },
    });
    expect(res.status).toBe(429);
    expect(handler).not.toHaveBeenCalled();
  }, 30_000);

  it("strictly limits mutating Better Auth GET routes", async () => {
    authConsumeSpy.mockResolvedValue("unavailable");
    const handler = vi.fn().mockResolvedValue(new Response(null, { status: 302 }));
    const res = await callRoute({
      path: "/api/auth/callback/github",
      module: { GET: handler },
    });
    expect(res.status).toBe(503);
    expect(authConsumeSpy).toHaveBeenCalledOnce();
    expect(handler).not.toHaveBeenCalled();
  });

  it("strictly fails get-session closed when authentication limiting is unavailable", async () => {
    authConsumeSpy.mockResolvedValue("unavailable");
    const handler = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const res = await callRoute({
      path: "/api/auth/get-session",
      module: { GET: handler },
    });
    expect(res.status).toBe(503);
    expect(authConsumeSpy).toHaveBeenCalledOnce();
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns 429 for exhausted password sign-in quota", async () => {
    signInConsumeSpy.mockResolvedValue("limited");
    const handler = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const res = await callRoute({
      path: "/api/auth/sign-in/email",
      method: "POST",
      headers: { origin: "http://localhost:5173" },
      module: { POST: handler },
    });
    expect(res.status).toBe(429);
    expect(handler).not.toHaveBeenCalled();
  });

  it("applies the password sign-in quota to the username route", async () => {
    signInConsumeSpy.mockResolvedValue("limited");
    const handler = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const res = await callRoute({
      path: "/api/auth/sign-in/username",
      method: "POST",
      headers: { origin: "http://localhost:5173" },
      module: { POST: handler },
    });
    expect(res.status).toBe(429);
    expect(signInConsumeSpy).toHaveBeenCalledOnce();
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns 503 when password sign-in limiting is unavailable", async () => {
    signInConsumeSpy.mockResolvedValue("unavailable");
    const handler = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const res = await callRoute({
      path: "/api/auth/sign-in/email",
      method: "POST",
      headers: { origin: "http://localhost:5173" },
      module: { POST: handler },
    });
    expect(res.status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
  });

  it("isolates exam login quotas by normalized username within a classroom IP", async () => {
    const limiter = new RateLimiterMemory({
      points: examSignInRateLimiter.points,
      duration: examSignInRateLimiter.duration,
    });
    examSignInConsumeSpy.mockImplementation(async (key: string) => {
      try {
        await limiter.consume(key);
        return "allowed";
      } catch (error) {
        if (error instanceof RateLimiterRes) return "limited";
        throw error;
      }
    });
    const handler: RequestHandler = async (event) =>
      new Response(JSON.stringify(await event.request.json()));
    const signIn = (username: string, ip = "203.0.113.42") =>
      callRoute({
        path: "/api/auth/sign-in/exam-password",
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        ip,
        body: { username, password: "synthetic-test-password" },
        module: { POST: handler },
      });

    for (let student = 0; student < 6; student++) {
      const response = await signIn(`student_${student}`);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        username: `student_${student}`,
        password: "synthetic-test-password",
      });
    }
    for (let attempt = 1; attempt < examSignInRateLimiter.points; attempt++) {
      expect((await signIn(" STUDENT_0 ")).status).toBe(200);
    }
    expect((await signIn("student_0")).status).toBe(429);
    expect((await signIn("student_1")).status).toBe(200);
    expect((await signIn("student_0", "203.0.113.43")).status).toBe(200);
    expect(signInConsumeSpy).not.toHaveBeenCalled();
    expect(authConsumeSpy).toHaveBeenCalledWith("203.0.113.42");
  });

  it.each([
    undefined,
    null,
    [],
    { username: {} },
    { username: "a".repeat(65) },
    { username: "invalid/name" },
  ])(
    "uses one bounded invalid-username bucket for malformed exam sign-in input %#",
    async (body) => {
      const response = await callRoute({
        path: "/api/auth/sign-in/exam-password",
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        ip: "203.0.113.42",
        body,
        module: { POST: () => new Response(null, { status: 204 }) },
      });
      expect(response.status).toBe(204);
      expect(examSignInConsumeSpy).toHaveBeenCalledWith('["203.0.113.42",""]');
    },
  );

  it("keeps the broader per-IP authentication limit on exam sign-in", async () => {
    authConsumeSpy.mockResolvedValue("limited");
    const handler = vi.fn();
    const response = await callRoute({
      path: "/api/auth/sign-in/exam-password",
      method: "POST",
      headers: { origin: "http://localhost:5173" },
      body: { username: "student_1" },
      module: { POST: handler },
    });
    expect(response.status).toBe(429);
    expect(examSignInConsumeSpy).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("fails exam sign-in closed when its username/IP limiter is unavailable", async () => {
    examSignInConsumeSpy.mockResolvedValue("unavailable");
    const handler = vi.fn();
    const response = await callRoute({
      path: "/api/auth/sign-in/exam-password",
      method: "POST",
      headers: { origin: "http://localhost:5173" },
      body: { username: "student_1" },
      module: { POST: handler },
    });
    expect(response.status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not disguise an unknown password sign-in limiter error", async () => {
    const limiterError = new Error("limiter bug");
    signInConsumeSpy.mockRejectedValue(limiterError);
    await expect(
      callRoute({
        path: "/api/auth/sign-in/email",
        method: "POST",
        headers: { origin: "http://localhost:5173" },
        module: { POST: vi.fn() },
      }),
    ).rejects.toBe(limiterError);
  });

  it("does not disguise an unknown auth-limiter error", async () => {
    const limiterError = new Error("limiter bug");
    authConsumeSpy.mockRejectedValue(limiterError);
    await expect(
      callRoute({
        path: "/api/auth/callback/github",
        module: { GET: vi.fn() },
      }),
    ).rejects.toBe(limiterError);
  });

  it("does not resolve admin access for a non-admin account", async () => {
    const user = await createTestUser({
      username: "teacher_fast_path",
      platformRole: "teacher",
    });

    const res = await callRoute({ path: "/dashboard", module: NO_RESOLVE, user });

    expect(res.status).toBe(405);
    expect(resolveAdminAccessSpy).not.toHaveBeenCalled();
  }, 30_000);

  it("redirects a must-change-password user to the change-password page", async () => {
    const user = await createTestUser({ username: "pw_user", mustChangePassword: true });
    const res = await callRoute({ path: "/settings", module: NO_RESOLVE, user });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/account/change-password");
  }, 30_000);

  it("redirects an unfinished super admin to the dedicated sign-in flow", async () => {
    const user = await createTestUser({
      username: "admin_user",
      platformRole: "admin",
      isSuperAdmin: true,
    });
    const res = await callRoute({
      path: "/dashboard",
      module: { GET: inspectAdminMode },
      user,
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "/admin-signin?returnTo=" + encodeURIComponent("/dashboard"),
    );
  }, 30_000);

  it("redirects an unverified super admin instead of granting ordinary access", async () => {
    const { getRedis, keys } = await import("@nojv/redis");
    await getRedis().del(keys.adminSessionMfa("test-session"));
    const user = await createTestUser({
      username: "admin_2fa_unverified",
      platformRole: "admin",
      isSuperAdmin: true,
      twoFactorEnabled: true,
    });
    const res = await callRoute({
      path: "/dashboard",
      module: { GET: inspectAdminMode },
      user,
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/admin-signin?returnTo=");
  }, 30_000);

  it("returns 403 for an unverified super admin API request", async () => {
    const user = await createTestUser({
      username: "admin_api_unverified",
      platformRole: "admin",
      isSuperAdmin: true,
      twoFactorEnabled: true,
    });
    const res = await callRoute({
      path: "/api/admin/users",
      module: { GET: inspectAdminMode },
      user,
    });
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: "super_admin_mfa_required" });
  }, 30_000);

  it("gives a verified super admin direct admin access", async () => {
    const { adminMfaKind, markVerifiedSession, securityGenerationProof } =
      await import("@nojv/application");
    const { getRedis, keys } = await import("@nojv/redis");
    const user = await createTestUser({
      username: "admin_2fa_verified",
      platformRole: "admin",
      isSuperAdmin: true,
      twoFactorEnabled: true,
    });
    await expect(
      markVerifiedSession("test-session", securityGenerationProof(user), adminMfaKind(user)),
    ).resolves.toBe(true);
    const res = await callRoute({
      path: "/dashboard",
      module: { GET: inspectAdminMode },
      user,
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ active: true });
    await getRedis().del(keys.adminSessionMfa("test-session"));
  }, 30_000);

  it("expires a stale super admin session in development", async () => {
    const user = await createTestUser({
      username: "admin_expired_session",
      platformRole: "admin",
      isSuperAdmin: true,
      twoFactorEnabled: true,
    });

    const res = await callRoute({
      path: "/admin",
      module: NO_RESOLVE,
      user,
      headers: { "x-test-session-created-at": "2020-01-01T00:00:00.000Z" },
    });

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/admin-signin?error=session-expired");
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(signOutSpy).toHaveBeenCalledWith({
      headers: expect.any(Headers),
      returnHeaders: true,
    });
  }, 30_000);

  it("binds a verified-factor handoff and grants the new superadmin session access", async () => {
    const {
      createStepUpHandoffTicket,
      hasAdminSessionMfa,
      hasFreshStepUp,
      clearStepUp,
      securityGenerationProof,
    } = await import("@nojv/application");
    const { getRedis, keys } = await import("@nojv/redis");
    const { STEP_UP_HANDOFF_COOKIE } = await import("#lib/server/step-up-handoff.js");
    const user = await createTestUser({
      username: "admin_handoff",
      platformRole: "admin",
      isSuperAdmin: true,
      twoFactorEnabled: true,
    });
    const proof = securityGenerationProof(user);
    const ticket = await createStepUpHandoffTicket(proof);

    const res = await callRoute({
      path: "/dashboard",
      module: { GET: inspectAdminMode },
      user,
      cookies: { [STEP_UP_HANDOFF_COOKIE]: ticket },
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ active: true });
    await expect(hasAdminSessionMfa("test-session", proof)).resolves.toBe(true);
    await expect(hasFreshStepUp("test-session", proof)).resolves.toBe(true);
    await getRedis().del(
      keys.adminSessionMfa("test-session"),
      keys.tokenPageMfa("test-session"),
    );
    await clearStepUp("test-session");
  }, 30_000);

  it("clears the session and redirects a disabled account to sign-in", async () => {
    const user = await createTestUser({ username: "disabled_user", disabled: true });
    const res = await callRoute({ path: "/settings", module: NO_RESOLVE, user });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/signin");
  }, 30_000);
});
