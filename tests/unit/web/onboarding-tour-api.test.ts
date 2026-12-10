import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { claimOnboardingTour, requireApiAuth } = vi.hoisted(() => ({
  claimOnboardingTour: vi.fn(),
  requireApiAuth: vi.fn(),
}));

vi.mock("#lib/server/auth.js", () => ({ requireApiAuth }));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: async () => "allowed" },
  writeApiRateLimiter: { consume: async () => "allowed" },
  draftApiRateLimiter: { consume: async () => "allowed" },
}));
vi.mock("@nojv/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nojv/application")>();
  return { ...actual, userDomain: { ...actual.userDomain, claimOnboardingTour } };
});

import { HttpError } from "@nojv/application";

import { handleApiRequest } from "#lib/server/api/handler.js";

const POST = (event: RequestEvent) => handleApiRequest(event);

function eventFor(platformRole: "admin" | "student" | "teacher" | null) {
  const url = new URL("https://nojv.test/api/account/onboarding-tour");
  return {
    url,
    request: new Request(url, { method: "POST" }),
    locals: {
      sessionUser: platformRole ? { id: `usr_${platformRole}`, platformRole } : null,
    },
  } as unknown as RequestEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireApiAuth.mockReturnValue({ userId: "authenticated" });
  claimOnboardingTour.mockResolvedValue(true);
});

describe("onboarding tour claim API", () => {
  it.each(["student", "teacher"] as const)("claims the stored %s tour", async (role) => {
    const response = await POST(eventFor(role));

    expect(await response.json()).toEqual({ show: true });
    expect(claimOnboardingTour).toHaveBeenCalledWith(`usr_${role}`, role);
  });

  it("does not start onboarding for stored admin accounts", async () => {
    const response = await POST(eventFor("admin"));

    expect(await response.json()).toEqual({ show: false });
    expect(claimOnboardingTour).not.toHaveBeenCalled();
  });

  it("refuses an unauthenticated claim", async () => {
    const response = await POST(eventFor(null));

    expect(response.status).toBe(401);
    expect(claimOnboardingTour).not.toHaveBeenCalled();
  });

  it.each([
    ["POST", "/api/account/onboarding-tour", undefined],
    ["GET", "/api/api-token-access", undefined],
    ["POST", "/api/admin-mode", JSON.stringify({ active: true })],
  ])("%s %s refuses a session whose profile is incomplete", async (method, path, body) => {
    requireApiAuth.mockImplementation(() => {
      throw new HttpError("Complete your profile first.", 403, { code: "profile_incomplete" });
    });
    const url = new URL(`https://nojv.test${path}`);
    const headers = body ? { "content-type": "application/json" } : undefined;
    const response = await handleApiRequest({
      url,
      request: new Request(url, { method, body, headers }),
      locals: { sessionUser: { id: "usr_new", platformRole: "student" }, session: { id: "s" } },
    } as unknown as RequestEvent);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "profile_incomplete" });
    expect(claimOnboardingTour).not.toHaveBeenCalled();
  });
});
