import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createOverride: vi.fn(),
  upsertFeedback: vi.fn(),
  actor: { userId: "teacher", platformRole: "teacher" },
}));

vi.mock("@nojv/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nojv/application")>();
  return {
    ...actual,
    scoreOverrideDomain: {
      ...actual.scoreOverrideDomain,
      createOverride: mocks.createOverride,
    },
    feedbackDomain: { ...actual.feedbackDomain, upsertFeedback: mocks.upsertFeedback },
  };
});
vi.mock("#lib/server/auth.js", () => ({ requireApiAuth: () => mocks.actor }));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: async () => "allowed" },
  writeApiRateLimiter: { consume: async () => "allowed" },
  registryTokenRateLimiter: { consume: async () => "allowed" },
}));
vi.mock("#lib/server/logger.js", () => ({ createLogger: () => ({ error: vi.fn() }) }));

import { handleApiRequest } from "#lib/server/api/handler.js";
import openapi from "../../../packages/core/openapi.json";

function event(method: string, body: unknown): RequestEvent {
  const url = new URL(`https://nojv.test/api/${method === "POST" ? "overrides" : "feedback"}`);
  return {
    url,
    request: new Request(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    locals: { requestId: "grading-subjects", sessionUser: { id: "teacher" }, apiToken: null },
  } as unknown as RequestEvent;
}
const POST = (e: RequestEvent) => handleApiRequest(e);
const PUT = (e: RequestEvent) => handleApiRequest(e);
const row = {
  courseMembershipId: "membership",
  problemId: "problem",
  assessmentId: "assignment",
  examId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const score = { problemId: "problem", overrideScore: 80, reason: "Manual grading" };
const contexts = [
  { type: "assignment", assignmentId: "assignment" },
  { type: "exam", examId: "exam" },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createOverride.mockResolvedValue({
    ...row,
    id: "override",
    overrideScore: 80,
    reason: "Manual grading",
    createdByUserId: "teacher",
    updatedByUserId: "teacher",
  });
  mocks.upsertFeedback.mockResolvedValue({
    ...row,
    id: "feedback",
    comment: "Review the boundary case.",
    authorUserId: "teacher",
  });
});

describe("grading API subjects", () => {
  it.each(contexts)(
    "passes $type membership identity unchanged to grading",
    async (context) => {
      const body = { ...score, context, courseMembershipId: "membership" };
      const response = await POST(event("POST", body));
      expect(response.status).toBe(201);
      expect(mocks.createOverride).toHaveBeenCalledWith(mocks.actor, body);
    },
  );

  it.each(contexts)("rejects missing, user, or mixed subjects for $type", async (context) => {
    for (const subject of [
      {},
      { userId: "user" },
      { courseMembershipId: "membership", userId: "user" },
      { courseMembershipId: "membership", userId: null },
    ]) {
      expect((await POST(event("POST", { ...score, context, ...subject }))).status).toBe(400);
    }
    expect(mocks.createOverride).not.toHaveBeenCalled();
  });

  it("rejects contest overrides with any subject", async () => {
    const context = { type: "contest", contestId: "contest" };
    for (const subject of [
      { userId: "user" },
      { courseMembershipId: "membership" },
      { userId: "user", courseMembershipId: "membership" },
    ]) {
      expect((await POST(event("POST", { ...score, context, ...subject }))).status).toBe(400);
    }
    expect(mocks.createOverride).not.toHaveBeenCalled();
  });

  it.each(contexts)(
    "uses membership identity for $type feedback and rejects legacy fields",
    async (context) => {
      const input = {
        courseMembershipId: "membership",
        problemId: "problem",
        comment: "Review the boundary case.",
      };
      expect((await PUT(event("PUT", { context, ...input }))).status).toBe(200);
      expect(mocks.upsertFeedback).toHaveBeenCalledWith(mocks.actor, { context, input });
      mocks.upsertFeedback.mockClear();
      expect(
        (await PUT(event("PUT", { context, ...input, studentUserId: "user" }))).status,
      ).toBe(400);
      expect(mocks.upsertFeedback).not.toHaveBeenCalled();
    },
  );

  it("documents membership subjects only in the API contract", () => {
    const requestSchema = (path: string, method: string) =>
      JSON.stringify(
        (openapi.paths as Record<string, Record<string, unknown>>)[path]?.[method],
      );
    const feedbackRequest = requestSchema("/api/feedback", "put");
    expect(feedbackRequest).toContain('"courseMembershipId"');
    expect(feedbackRequest).toContain('"additionalProperties":false');
    const overrideRequest = requestSchema("/api/overrides", "post");
    expect(overrideRequest).toContain('"courseMembershipId"');
    expect(overrideRequest).not.toContain('"userId"');
    expect(overrideRequest).not.toContain('"contest"');
  });
});
