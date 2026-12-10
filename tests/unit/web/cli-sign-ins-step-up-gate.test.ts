import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSecurityFactorStateMock,
  hasTokenPageMfaMock,
  hasFreshStepUpMock,
  markVerifiedSessionMock,
  grantAdminModeMock,
  verifyStepUpCodeMock,
  createApiTokenMock,
  revokeApiTokenMock,
  decideDeviceMock,
  describeDeviceMock,
  stepUpConsumeMock,
  apiConsumeMock,
  formLimitMock,
} = vi.hoisted(() => ({
  getSecurityFactorStateMock: vi.fn(),
  hasTokenPageMfaMock: vi.fn(),
  hasFreshStepUpMock: vi.fn(),
  markVerifiedSessionMock: vi.fn(),
  grantAdminModeMock: vi.fn(),
  verifyStepUpCodeMock: vi.fn(),
  createApiTokenMock: vi.fn(),
  revokeApiTokenMock: vi.fn(),
  decideDeviceMock: vi.fn(),
  describeDeviceMock: vi.fn(),
  stepUpConsumeMock: vi.fn(),
  apiConsumeMock: vi.fn(),
  formLimitMock: vi.fn(),
}));

vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: apiConsumeMock },
  writeApiRateLimiter: { consume: apiConsumeMock },
  draftApiRateLimiter: { consume: apiConsumeMock },
  consumeFormRateLimitInternal: formLimitMock,
  stepUpAttemptRateLimiter: { consume: stepUpConsumeMock },
}));

vi.mock("#lib/server/step-up.js", async () => {
  const actual =
    await vi.importActual<typeof import("#lib/server/step-up.js")>("#lib/server/step-up.js");
  return {
    ...actual,
    verifyStepUpCode: verifyStepUpCodeMock,
  };
});

vi.mock("@nojv/application", async () => {
  const actual = await vi.importActual<typeof import("@nojv/application")>("@nojv/application");
  return {
    ...actual,
    getSecurityFactorState: getSecurityFactorStateMock,
    hasTokenPageMfa: hasTokenPageMfaMock,
    hasFreshStepUp: hasFreshStepUpMock,
    markVerifiedSession: markVerifiedSessionMock,
    grantAdminMode: grantAdminModeMock,
    apiTokenDomain: {
      ...actual.apiTokenDomain,
      createApiToken: createApiTokenMock,
      revokeApiToken: revokeApiTokenMock,
      decideDeviceAuthorization: decideDeviceMock,
      describeDeviceAuthorization: describeDeviceMock,
      listApiTokens: vi.fn(),
      expiryPresets: [],
    },
  };
});

import { actions, load } from "../../../apps/web/src/routes/(app)/account/cli/+page.server.js";
import { actions as verifyActions } from "../../../apps/web/src/routes/(app)/account/cli/verify/+page.server.js";
import {
  actions as deviceActions,
  load as deviceLoad,
} from "../../../apps/web/src/routes/(app)/device/+page.server.js";
import { findApiOperation } from "@nojv/core/api";
import { handleApiRequest } from "#lib/server/api/handler.js";

function apiTokenAccess(event: RequestEvent): Promise<Response> {
  const url = new URL("http://localhost/api/api-token-access");
  return handleApiRequest({ ...event, url, request: new Request(url) });
}

function makeEvent(body?: FormData): RequestEvent {
  return {
    locals: {
      user: { id: "usr_1" },
      session: { id: "sess_1" },
      sessionUser: {
        id: "usr_1",
        username: "alice",
        name: "Alice",
        email: "a@example.com",
        emailVerified: true,
        platformRole: "student",
        twoFactorEnabled: true,
        disabled: false,
        isSuperAdmin: false,
        mustChangePassword: false,
        securityGeneration: 7,
      },
      apiTokenActor: null,
    },
    request: new Request("http://localhost/account/cli", {
      method: "POST",
      body: body ?? new FormData(),
    }),
    url: new URL("http://localhost/account/cli"),
    getClientAddress: () => "127.0.0.1",
  } as unknown as RequestEvent;
}

function verifyEvent(code: string, purpose = "cli", returnTo?: string): RequestEvent {
  const body = new FormData();
  body.set("code", code);
  body.set("purpose", purpose);
  if (returnTo) body.set("returnTo", returnTo);
  const event = makeEvent(body);
  if (purpose === "admin-mode") {
    event.locals.sessionUser!.platformRole = "admin";
  }
  return event;
}

async function caught(
  fn: () => Promise<unknown>,
): Promise<{ status: number; location: string }> {
  try {
    await fn();
    throw new Error("expected a redirect to be thrown");
  } catch (err) {
    return err as { status: number; location: string };
  }
}

beforeEach(() => {
  getSecurityFactorStateMock.mockReset().mockResolvedValue({
    hasPasskey: false,
    hasSecurityFactor: true,
    hasTotp: true,
  });
  hasTokenPageMfaMock.mockReset().mockResolvedValue(true);
  hasFreshStepUpMock.mockReset().mockResolvedValue(true);
  markVerifiedSessionMock.mockReset().mockResolvedValue(true);
  grantAdminModeMock.mockReset().mockResolvedValue(true);
  verifyStepUpCodeMock.mockReset();
  createApiTokenMock.mockReset();
  revokeApiTokenMock.mockReset();
  decideDeviceMock.mockReset().mockResolvedValue(undefined);
  describeDeviceMock
    .mockReset()
    .mockResolvedValue({ userCode: "ABCD-EFGH", clientName: "cli" });
  stepUpConsumeMock.mockReset().mockResolvedValue("allowed");
  apiConsumeMock.mockReset().mockResolvedValue("allowed");
  formLimitMock.mockReset().mockResolvedValue(null);
});

describe("api-tokens load gate", () => {
  it("redirects to account setup when no security factor exists", async () => {
    getSecurityFactorStateMock.mockResolvedValue({ hasSecurityFactor: false });
    const thrown = await caught(() => load(makeEvent()));
    expect(thrown.status).toBe(302);
    expect(thrown.location).toBe(
      "/settings?setupSecurity=1&returnTo=" + encodeURIComponent("/account/cli"),
    );
  });

  it("redirects to /verify when the session has not passed the token-page step-up", async () => {
    hasTokenPageMfaMock.mockResolvedValue(false);
    const thrown = await caught(() => load(makeEvent()));
    expect(thrown.status).toBe(302);
    expect(thrown.location).toBe("/account/cli/verify");
  });
});

describe("api-token access status", () => {
  it("does not accept CLI credentials, so the request gate refuses a bearer token", () => {
    expect(findApiOperation("GET", "/api/api-token-access")?.meta).toMatchObject({
      credentials: false,
      anonymous: false,
    });
  });

  it("rejects a request without a cookie session", async () => {
    const event = makeEvent();
    event.locals.session = null;
    event.locals.sessionUser = null;

    const response = await apiTokenAccess(event);

    expect(response.status).toBe(401);
    expect(getSecurityFactorStateMock).not.toHaveBeenCalled();
  });

  it("requires setup when no security factor exists", async () => {
    getSecurityFactorStateMock.mockResolvedValue({ hasSecurityFactor: false });

    const response = await apiTokenAccess(makeEvent());

    await expect(response.json()).resolves.toEqual({
      setupRequired: true,
      verificationRequired: false,
    });
    expect(hasTokenPageMfaMock).not.toHaveBeenCalled();
  });

  it("requires verification when the page grant is missing", async () => {
    hasTokenPageMfaMock.mockResolvedValue(false);

    const response = await apiTokenAccess(makeEvent());

    await expect(response.json()).resolves.toEqual({
      setupRequired: false,
      verificationRequired: true,
    });
  });

  it("allows navigation when the page grant is fresh", async () => {
    const response = await apiTokenAccess(makeEvent());

    await expect(response.json()).resolves.toEqual({
      setupRequired: false,
      verificationRequired: false,
    });
  });
});

const guardedActions = [
  ["create", () => actions.create, createApiTokenMock] as const,
  ["revoke", () => actions.revoke, revokeApiTokenMock] as const,
];

describe("api-tokens action guard", () => {
  it.each(guardedActions)(
    "%s returns fail(403) when the fresh (10-minute) step-up marker is missing",
    async (_name, getAction, domainMock) => {
      hasFreshStepUpMock.mockResolvedValue(false);
      const result = await getAction()(makeEvent());
      expect(result).toMatchObject({ status: 403 });
      expect(hasFreshStepUpMock).toHaveBeenCalledWith("sess_1", {
        userId: "usr_1",
        securityGeneration: 7,
      });
      expect(domainMock).not.toHaveBeenCalled();
    },
  );

  it.each(guardedActions)(
    "%s still requires a fresh step-up even when the 1h page marker is present",
    async (_name, getAction, domainMock) => {
      hasTokenPageMfaMock.mockResolvedValue(true);
      hasFreshStepUpMock.mockResolvedValue(false);
      const result = await getAction()(makeEvent());
      expect(result).toMatchObject({ status: 403 });
      expect(domainMock).not.toHaveBeenCalled();
    },
  );

  it.each(guardedActions)(
    "%s returns fail(403) when no security factor exists",
    async (_name, getAction, domainMock) => {
      getSecurityFactorStateMock.mockResolvedValue({ hasSecurityFactor: false });
      const result = await getAction()(makeEvent());
      expect(result).toMatchObject({ status: 403 });
      expect(domainMock).not.toHaveBeenCalled();
    },
  );

  it("create proceeds when a factor exists and the step-up is fresh", async () => {
    createApiTokenMock.mockResolvedValue({ token: "tok", item: { id: "t1" } });
    const result = await actions.create(makeEvent());
    expect(createApiTokenMock).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ kind: "created" });
  });
});

describe("api-tokens verify action", () => {
  it("returns the form limiter failure before consuming step-up quota", async () => {
    formLimitMock.mockResolvedValue({ status: 503, data: { error: "unavailable" } });
    const result = await verifyActions.default(verifyEvent("123456"));
    expect(result).toMatchObject({ status: 503 });
    expect(stepUpConsumeMock).not.toHaveBeenCalled();
    expect(verifyStepUpCodeMock).not.toHaveBeenCalled();
    expect(markVerifiedSessionMock).not.toHaveBeenCalled();
  });

  it("returns 429 when the verification quota is exhausted", async () => {
    stepUpConsumeMock.mockResolvedValue("limited");
    const result = await verifyActions.default(verifyEvent("123456"));
    expect(result).toMatchObject({ status: 429 });
    expect(verifyStepUpCodeMock).not.toHaveBeenCalled();
  });

  it("returns 503 when verification limiting is unavailable", async () => {
    stepUpConsumeMock.mockResolvedValue("unavailable");
    const result = await verifyActions.default(verifyEvent("123456"));
    expect(result).toMatchObject({ status: 503 });
    expect(verifyStepUpCodeMock).not.toHaveBeenCalled();
    expect(markVerifiedSessionMock).not.toHaveBeenCalled();
  });

  it("does not disguise an unknown verification-limiter error", async () => {
    const limiterError = new Error("limiter bug");
    stepUpConsumeMock.mockRejectedValue(limiterError);
    await expect(verifyActions.default(verifyEvent("123456"))).rejects.toBe(limiterError);
    expect(verifyStepUpCodeMock).not.toHaveBeenCalled();
    expect(markVerifiedSessionMock).not.toHaveBeenCalled();
  });

  it.each([
    { label: "a malformed code", reason: "malformed", code: "12ab", status: 400 },
    { label: "a replayed TOTP code", reason: "replayed", code: "123456", status: 401 },
    { label: "an invalid code", reason: "invalid", code: "123456", status: 401 },
  ] as const)("rejects $label with fail($status)", async ({ reason, code, status }) => {
    verifyStepUpCodeMock.mockResolvedValue({ ok: false, reason });
    const result = await verifyActions.default(verifyEvent(code));
    expect(result).toMatchObject({ status });
    expect(markVerifiedSessionMock).not.toHaveBeenCalled();
  });

  it("verifies a valid code and marks the token-page step-up", async () => {
    verifyStepUpCodeMock.mockResolvedValue({ ok: true });
    const thrown = await caught(() => verifyActions.default(verifyEvent("123456")));
    expect(verifyStepUpCodeMock).toHaveBeenCalledWith(
      { userId: "usr_1", securityGeneration: 7 },
      "123456",
      expect.any(Headers),
      true,
    );
    expect(markVerifiedSessionMock).toHaveBeenCalledWith(
      "sess_1",
      { userId: "usr_1", securityGeneration: 7 },
      "none",
    );
    expect(thrown.status).toBe(303);
    expect(thrown.location).toBe("/account/cli");
  });

  it("rejects a recovery code for privileged step-up", async () => {
    verifyStepUpCodeMock.mockResolvedValue({ ok: false, reason: "malformed" });
    const result = await verifyActions.default(verifyEvent("abc12-XY34z"));
    expect(verifyStepUpCodeMock).toHaveBeenCalledOnce();
    expect(markVerifiedSessionMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 400 });
  });

  it("grants admin mode only after a verified code for the fixed admin-mode purpose", async () => {
    verifyStepUpCodeMock.mockResolvedValue({ ok: true });

    const thrown = await caught(() =>
      verifyActions.default(verifyEvent("123456", "admin-mode")),
    );

    const proof = { userId: "usr_1", securityGeneration: 7 };
    expect(markVerifiedSessionMock).toHaveBeenCalledWith("sess_1", proof, "regular");
    expect(grantAdminModeMock).toHaveBeenCalledWith("sess_1", {
      ...proof,
      disabled: false,
      platformRole: "admin",
      isSuperAdmin: false,
    });
    expect(thrown).toEqual({ status: 303, location: "/admin" });
  });

  it("ignores arbitrary returnTo values and uses the purpose's fixed destination", async () => {
    verifyStepUpCodeMock.mockResolvedValue({ ok: true });

    const thrown = await caught(() =>
      verifyActions.default(
        verifyEvent("123456", "https://evil.test", "//evil.test/steal-session"),
      ),
    );

    expect(grantAdminModeMock).not.toHaveBeenCalled();
    expect(thrown).toEqual({ status: 303, location: "/account/cli" });
  });
});

function deviceEvent(): RequestEvent {
  const body = new FormData();
  body.set("userCode", "ABCD-EFGH");
  body.set("decision", "approve");
  const event = makeEvent(body);
  event.url = new URL("http://localhost/device?code=ABCD-EFGH");
  return event;
}

describe("device approval gate", () => {
  it("asks a user without a security factor to set one up", async () => {
    getSecurityFactorStateMock.mockResolvedValue({
      hasSecurityFactor: false,
      hasTotp: false,
      hasPasskey: false,
    });
    const data = await deviceLoad(deviceEvent());
    expect(data.stepUp).toMatchObject({ setupRequired: true, required: false });
  });

  it("refuses approval without a security factor", async () => {
    getSecurityFactorStateMock.mockResolvedValue({ hasSecurityFactor: false });
    const result = await deviceActions.default(deviceEvent());
    expect(result).toMatchObject({ status: 403 });
    expect(decideDeviceMock).not.toHaveBeenCalled();
  });

  it("refuses approval without a fresh step-up", async () => {
    hasFreshStepUpMock.mockResolvedValue(false);
    const result = await deviceActions.default(deviceEvent());
    expect(result).toMatchObject({ status: 403 });
    expect(decideDeviceMock).not.toHaveBeenCalled();
  });

  it("approves with a factor and a fresh step-up", async () => {
    const result = await deviceActions.default(deviceEvent());
    expect(result).toEqual({ decided: "approved" });
    expect(decideDeviceMock).toHaveBeenCalledWith({
      userCode: "ABCD-EFGH",
      userId: "usr_1",
      approve: true,
    });
  });
});
