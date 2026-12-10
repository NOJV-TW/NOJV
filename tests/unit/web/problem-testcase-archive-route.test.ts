import { error, type RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exportTestcaseArchive: vi.fn(),
  exportBundle: vi.fn(),
  canAuthorProblems: vi.fn(),
  canCreateAdvancedProblems: vi.fn(),
  requireApiAuth: vi.fn(),
}));

vi.mock("@nojv/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nojv/application")>();
  return {
    ...actual,
    problemDomain: {
      ...actual.problemDomain,
      exportTestcaseArchive: mocks.exportTestcaseArchive,
      exportBundle: mocks.exportBundle,
      canAuthorProblems: mocks.canAuthorProblems,
      assertCanCreateAdvancedProblems: async () => {
        if (!(await mocks.canCreateAdvancedProblems())) {
          throw new actual.ForbiddenError("denied", { code: "advanced_authoring_forbidden" });
        }
      },
    },
  };
});
vi.mock("#lib/server/auth.js", () => ({ requireApiAuth: mocks.requireApiAuth }));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: async () => "allowed" },
  writeApiRateLimiter: { consume: async () => "allowed" },
  registryTokenRateLimiter: { consume: async () => "allowed" },
}));
vi.mock("#lib/server/logger.js", () => ({ createLogger: () => ({ error: vi.fn() }) }));

import { NotFoundError } from "@nojv/application";
import { createClient } from "../../../packages/cli/src/lib/client";
import { fallback as GET } from "../../../apps/web/src/routes/api/[...rest]/+server";

const actor = { userId: "usr_staff", username: "staff", platformRole: "student" as const };

function event(rest = "problems/prob_1/testcase-archive"): Parameters<typeof GET>[0] {
  const url = new URL(`https://nojv.test/api/${rest}`);
  return {
    url,
    params: { rest },
    request: new Request(url),
    locals: { requestId: "testcase-download", sessionUser: { id: actor.userId } },
  } as unknown as RequestEvent as Parameters<typeof GET>[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireApiAuth.mockReturnValue(actor);
});

describe("GET /api/problems/{id}/testcase-archive", () => {
  it("streams the testcase archive as a ZIP attachment", async () => {
    mocks.exportTestcaseArchive.mockResolvedValue({
      fileName: "problem-42-testcases.zip",
      body: new Blob([new Uint8Array([0x50, 0x4b])]).stream(),
    });

    const response = await GET(event());

    expect(mocks.exportTestcaseArchive).toHaveBeenCalledWith(actor, "prob_1");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="problem-42-testcases.zip"',
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b]));
  });

  it("sends the first bytes before the archive is finished", async () => {
    mocks.exportTestcaseArchive.mockResolvedValue({
      fileName: "problem-42-testcases.zip",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([0x50, 0x4b]));
        },
      }),
    });

    const response = await GET(event());

    expect(response.headers.get("content-length")).toBeNull();
    const reader = response.body?.getReader();
    expect((await reader?.read())?.value).toEqual(new Uint8Array([0x50, 0x4b]));
    await reader?.cancel();
  });

  it("streams the problem bundle as a ZIP attachment", async () => {
    mocks.exportBundle.mockResolvedValue(new Blob([new Uint8Array([0x50, 0x4b])]).stream());

    const response = await GET(event("problems/prob_1/bundle"));

    expect(mocks.exportBundle).toHaveBeenCalledWith(actor, "prob_1");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="problem-prob_1.zip"',
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b]));
  });

  it("hands the CLI client both downloads as named files", async () => {
    mocks.exportTestcaseArchive.mockResolvedValue({
      fileName: "problem-42-testcases.zip",
      body: new Blob([new Uint8Array([0x50, 0x4b])]).stream(),
    });
    mocks.exportBundle.mockResolvedValue(new Blob([new Uint8Array([0x50, 0x4b])]).stream());
    const client = createClient({
      url: "https://nojv.test",
      fetch: async (input) =>
        GET(event(new URL((input as Request).url).pathname.replace(/^\/api\//, ""))),
    });

    const archive = await client.problems.testcaseArchive({ id: "prob_1" });
    const bundle = await client.problems.exportBundle({ id: "prob_1" });

    expect(archive.body.name).toBe("problem-42-testcases.zip");
    expect(new Uint8Array(await archive.body.arrayBuffer())).toEqual(
      new Uint8Array([0x50, 0x4b]),
    );
    expect(bundle.name).toBe("problem-prob_1.zip");
    expect(bundle.size).toBe(2);
  });

  it("answers not found when the actor cannot read the problem content", async () => {
    mocks.exportTestcaseArchive.mockRejectedValue(
      new NotFoundError("Problem not found: prob_1"),
    );

    const response = await GET(event());

    expect(response.status).toBe(404);
    expect(response.headers.get("content-disposition")).toBeNull();
  });

  it("requires authentication before reading any testcases", async () => {
    mocks.requireApiAuth.mockImplementation(() => error(401, "Authentication required"));

    const response = await GET(event());

    expect(response.status).toBe(401);
    expect(mocks.exportTestcaseArchive).not.toHaveBeenCalled();
  });
});

describe("GET /api/problems/advanced-scaffold", () => {
  it("needs only the advanced grant and downloads as a ZIP attachment", async () => {
    mocks.canAuthorProblems.mockResolvedValue(false);
    mocks.canCreateAdvancedProblems.mockResolvedValue(true);

    const response = await GET(event("problems/advanced-scaffold"));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename=".+\.zip"$/u,
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer()).slice(0, 2)).toEqual(
      new Uint8Array([0x50, 0x4b]),
    );
  });

  it("refuses users without the advanced grant", async () => {
    mocks.canCreateAdvancedProblems.mockResolvedValue(false);

    const response = await GET(event("problems/advanced-scaffold"));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "advanced_authoring_forbidden" });
  });
});
