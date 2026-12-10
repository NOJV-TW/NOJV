import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listAnnouncements } = vi.hoisted(() => ({ listAnnouncements: vi.fn() }));

vi.mock("@nojv/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nojv/application")>();
  return {
    ...actual,
    courseDomain: {
      ...actual.courseDomain,
      listRecentAnnouncementsForCourse: listAnnouncements,
    },
  };
});
vi.mock("#lib/server/auth.js", () => ({
  requireApiAuth: () => ({ userId: "usr_1", platformRole: "student" }),
}));
vi.mock("#lib/server/course-access.js", () => ({
  loadCourseAccess: async () => ({ course: { id: "c1" }, isManager: false }),
}));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: async () => "allowed" },
  writeApiRateLimiter: { consume: async () => "allowed" },
  draftApiRateLimiter: { consume: async () => "allowed" },
}));
vi.mock("#lib/server/logger.js", () => ({ createLogger: () => ({ error: vi.fn() }) }));

import { handleApiRequest } from "#lib/server/api/handler.js";

function apiEvent(method: string, path: string): RequestEvent {
  const url = new URL(`https://nojv.test${path}`);
  return {
    url,
    request: new Request(url, { method }),
    locals: {
      requestId: "http-semantics",
      session: { id: "sess_1" },
      sessionUser: { id: "usr_1", platformRole: "student", isSuperAdmin: false },
      apiTokenActor: null,
    },
  } as unknown as RequestEvent;
}

const announcement = (id: string) => ({
  id,
  title: id,
  content: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  authorName: "T",
  authorInitial: "T",
  pinned: false,
  published: true,
  audience: "all",
  expiresAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("contract API HTTP semantics", () => {
  it("answers a wrong method on an existing path with 405 and Allow", async () => {
    const response = await handleApiRequest(apiEvent("PUT", "/api/courses/c1/announcements"));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")?.split(", ").sort()).toEqual(["GET", "POST"]);
    expect(await response.json()).toMatchObject({ code: "method_not_allowed" });
  });

  it("keeps 404 for a path no operation serves", async () => {
    const response = await handleApiRequest(apiEvent("GET", "/api/no-such-thing"));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("marks successful contract responses private and uncacheable", async () => {
    listAnnouncements.mockResolvedValue([]);
    const response = await handleApiRequest(apiEvent("GET", "/api/courses/c1/announcements"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("GET /api/courses/{courseId}/announcements", () => {
  it("reports a next cursor when more announcements exist than the limit", async () => {
    listAnnouncements.mockResolvedValue([announcement("a1"), announcement("a2")]);
    const response = await handleApiRequest(
      apiEvent("GET", "/api/courses/c1/announcements?limit=1"),
    );
    expect(await response.json()).toMatchObject({ items: [{ id: "a1" }], nextCursor: "a1" });
    expect(listAnnouncements).toHaveBeenCalledWith("c1", 2, expect.anything(), undefined);
  });

  it("passes the cursor through and ends with a null cursor", async () => {
    listAnnouncements.mockResolvedValue([announcement("a2")]);
    const response = await handleApiRequest(
      apiEvent("GET", "/api/courses/c1/announcements?limit=1&cursor=a1"),
    );
    expect(await response.json()).toMatchObject({ items: [{ id: "a2" }], nextCursor: null });
    expect(listAnnouncements).toHaveBeenCalledWith("c1", 2, expect.anything(), "a1");
  });
});
