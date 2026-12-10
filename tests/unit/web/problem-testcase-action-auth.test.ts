import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  assertProblemEditAccess,
  canAuthorProblems,
  createTestcaseSetRecord,
  deleteTestcaseRecord,
  deleteTestcaseSetRecord,
  importBundle,
  requireApiAuth,
  requireAuth,
  updateTestcaseRecord,
  updateTestcaseSetRecord,
} = vi.hoisted(() => ({
  assertProblemEditAccess: vi.fn(),
  canAuthorProblems: vi.fn(),
  createTestcaseSetRecord: vi.fn(),
  deleteTestcaseRecord: vi.fn(),
  deleteTestcaseSetRecord: vi.fn(),
  importBundle: vi.fn(),
  requireApiAuth: vi.fn(),
  requireAuth: vi.fn(),
  updateTestcaseRecord: vi.fn(),
  updateTestcaseSetRecord: vi.fn(),
}));

vi.mock("#lib/server/auth.js", () => ({ requireApiAuth, requireAuth }));
vi.mock("#lib/server/shared/action-handlers.js", () => ({
  withAction: (handler: (event: RequestEvent) => Promise<unknown>) => handler,
}));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: async () => "allowed" },
  writeApiRateLimiter: { consume: async () => "allowed" },
  draftApiRateLimiter: { consume: async () => "allowed" },
}));
vi.mock("#lib/server/logger.js", () => ({ createLogger: () => ({ error: vi.fn() }) }));
vi.mock("#lib/server/shared/load-wrapper.js", () => ({
  handleLoad: (handler: (event: RequestEvent) => Promise<unknown>) => handler,
}));
vi.mock("$app/navigation", () => ({
  beforeNavigate: vi.fn(),
  goto: vi.fn(),
  refreshAll: vi.fn(),
}));
vi.mock("$app/forms", () => ({
  applyAction: vi.fn(),
  deserialize: vi.fn(),
  enhance: vi.fn(),
}));
vi.mock("sveltekit-superforms", () => ({ message: vi.fn(), superValidate: vi.fn() }));
vi.mock("sveltekit-superforms/adapters", () => ({ zod4: vi.fn() }));
vi.mock("@nojv/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nojv/application")>();
  return {
    ...actual,
    problemDomain: {
      ...actual.problemDomain,
      assertProblemEditAccess,
      canAuthorProblems,
      createProblemTestcaseSetRecord: createTestcaseSetRecord,
      deleteTestcaseRecord,
      deleteTestcaseSetRecord,
      importBundle,
      updateTestcaseRecord,
      updateTestcaseSetRecord,
    },
    registryDomain: {},
  };
});

const { actions } =
  await import("../../../apps/web/src/routes/(app)/problems/[problemId]/edit/+page.server.js");
const { handleApiRequest } = await import("#lib/server/api/handler.js");
const { ForbiddenError } = await import("@nojv/application");

function importProblemBundle(
  body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array> = new Uint8Array([1, 2, 3]),
) {
  const url = new URL("http://localhost/api/problems/prob_1/bundle");
  return handleApiRequest({
    url,
    request: new Request(url, {
      method: "PUT",
      headers: { "content-type": "application/zip" },
      body,
      duplex: "half",
    } as RequestInit),
    locals: { requestId: "bundle-import", sessionUser: { id: actor.userId } },
  } as unknown as RequestEvent);
}

const actor = {
  emailVerified: true,
  platformRole: "teacher" as const,
  userId: "usr_author",
  username: "author",
};

const mutationFunctions = [
  createTestcaseSetRecord,
  updateTestcaseSetRecord,
  deleteTestcaseSetRecord,
  updateTestcaseRecord,
  deleteTestcaseRecord,
];

beforeEach(() => {
  vi.clearAllMocks();
  requireAuth.mockReturnValue(actor);
  requireApiAuth.mockReturnValue(actor);
  assertProblemEditAccess.mockResolvedValue(undefined);
  canAuthorProblems.mockResolvedValue(true);
  createTestcaseSetRecord.mockResolvedValue({ id: "set_1" });
  importBundle.mockResolvedValue({ id: "prob_1", testcaseCount: 1, workspaceCount: 0 });
});

describe("problem testcase action authentication", () => {
  it("allows an existing owner to import without creation eligibility", async () => {
    const owner = { ...actor, emailVerified: false, platformRole: "student" as const };
    requireApiAuth.mockReturnValue(owner);
    canAuthorProblems.mockResolvedValue(false);
    const response = await importProblemBundle();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: "prob_1",
      testcaseCount: 1,
      workspaceCount: 0,
    });
    expect(canAuthorProblems).not.toHaveBeenCalled();
    expect(assertProblemEditAccess).toHaveBeenCalledWith(owner, "prob_1");
    expect(importBundle).toHaveBeenCalledWith(owner, "prob_1", Buffer.from([1, 2, 3]));
  });

  it.each([
    "createTestcaseSet",
    "updateTestcaseSet",
    "deleteTestcaseSet",
    "updateTestcase",
    "deleteTestcase",
  ] as const)(
    "blocks unauthenticated %s before parsing or domain side effects",
    async (name) => {
      requireAuth.mockImplementation(() => {
        throw new Error("Authentication required");
      });
      const action = actions[name];
      if (!action) throw new Error(`Missing action: ${name}`);
      const formData = vi.fn();
      const event = {
        locals: {},
        params: { problemId: "prob_1" },
        request: { formData },
      } as unknown as Parameters<typeof action>[0];

      await expect(action(event)).rejects.toThrow("Authentication required");

      expect(formData).not.toHaveBeenCalled();
      for (const mutate of mutationFunctions) expect(mutate).not.toHaveBeenCalled();
    },
  );

  it.each([
    "createTestcaseSet",
    "updateTestcaseSet",
    "deleteTestcaseSet",
    "updateTestcase",
    "deleteTestcase",
  ] as const)("blocks a non-owner %s before parsing or domain side effects", async (name) => {
    assertProblemEditAccess.mockRejectedValue(
      new Error("Only the author or an admin can modify this problem."),
    );
    const action = actions[name];
    if (!action) throw new Error(`Missing action: ${name}`);
    const formData = vi.fn();
    const event = {
      locals: {},
      params: { problemId: "prob_1" },
      request: { formData },
    } as unknown as Parameters<typeof action>[0];

    await expect(action(event)).rejects.toThrow(/author or an admin/i);

    expect(assertProblemEditAccess).toHaveBeenCalledWith(actor, "prob_1");
    expect(formData).not.toHaveBeenCalled();
    for (const mutate of mutationFunctions) expect(mutate).not.toHaveBeenCalled();
  });

  it("allows an admin through ownership before parsing a testcase mutation", async () => {
    const admin = { ...actor, platformRole: "admin" as const };
    requireAuth.mockReturnValue(admin);
    const form = new FormData();
    form.set(
      "data",
      JSON.stringify({
        cases: [{ input: "1", output: "1" }],
        description: "",
        weight: 1,
      }),
    );
    const formData = vi.fn().mockResolvedValue(form);
    const action = actions.createTestcaseSet;
    if (!action) throw new Error("Missing action: createTestcaseSet");

    await expect(
      action({
        locals: {},
        params: { problemId: "prob_1" },
        request: { formData },
      } as unknown as Parameters<typeof action>[0]),
    ).resolves.toEqual({ id: "set_1", success: true });

    expect(assertProblemEditAccess).toHaveBeenCalledWith(admin, "prob_1");
    expect(assertProblemEditAccess.mock.invocationCallOrder[0]).toBeLessThan(
      formData.mock.invocationCallOrder[0]!,
    );
    expect(createTestcaseSetRecord).toHaveBeenCalledWith(
      admin,
      "prob_1",
      expect.objectContaining({ weight: 1 }),
    );
  });
});

describe("problem bundle import authorization", () => {
  it("blocks a non-owner before reading the bundle", async () => {
    assertProblemEditAccess.mockRejectedValue(
      new ForbiddenError("Only the author or an admin can modify this problem."),
    );
    const pull = vi.fn();

    const response = await importProblemBundle(
      new ReadableStream({ pull }, { highWaterMark: 0 }),
    );

    expect(pull).not.toHaveBeenCalled();

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: "forbidden",
      message: "Only the author or an admin can modify this problem.",
    });
    expect(assertProblemEditAccess).toHaveBeenCalledWith(actor, "prob_1");
    expect(importBundle).not.toHaveBeenCalled();
  });

  it("allows an admin through ownership before importing the bundle", async () => {
    const admin = { ...actor, platformRole: "admin" as const };
    requireApiAuth.mockReturnValue(admin);

    expect((await importProblemBundle()).status).toBe(200);

    expect(assertProblemEditAccess).toHaveBeenCalledWith(admin, "prob_1");
    expect(assertProblemEditAccess.mock.invocationCallOrder[0]).toBeLessThan(
      importBundle.mock.invocationCallOrder[0]!,
    );
    expect(importBundle).toHaveBeenCalledWith(
      expect.objectContaining({ platformRole: "admin", userId: admin.userId }),
      "prob_1",
      Buffer.from([1, 2, 3]),
    );
  });

  it("rejects an empty bundle without importing", async () => {
    const response = await importProblemBundle(new Uint8Array());

    expect(response.status).toBe(400);
    expect(importBundle).not.toHaveBeenCalled();
  });
});
