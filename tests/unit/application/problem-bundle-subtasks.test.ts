import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Storage from "@nojv/storage";

const h = vi.hoisted(() => ({
  setCreate: vi.fn(),
  testcaseCreateMany: vi.fn(),
  setsFindByProblemId: vi.fn(),
  assertInUseProblemAwardsPoints: vi.fn(),
  objects: new Map<string, string>(),
}));

vi.mock("../../../packages/application/src/shared/uploaded-image", () => ({
  ensureProblemImageInventory: vi.fn(),
}));

vi.mock("../../../packages/application/src/problem/permissions", () => ({
  assertProblemEditAccess: vi.fn(),
  assertProblemOwnership: vi.fn(),
  lockProblemForEdit: vi.fn().mockResolvedValue({
    id: "prob_1",
    activeStorageBytes: 0,
    judgeConfig: { type: "standard" },
    checkerStorage: null,
    interactorStorage: null,
  }),
}));

vi.mock("../../../packages/application/src/problem/subtask-points", () => ({
  assertInUseProblemAwardsPoints: h.assertInUseProblemAwardsPoints,
}));

vi.mock("../../../packages/application/src/problem/storage-budget", () => ({
  PROBLEM_STORAGE_BUDGET_BYTES: 50 * 1024 * 1024,
  assertProblemStorageBudget: vi.fn(),
}));

vi.mock("@nojv/db", () => ({
  Prisma: { DbNull: null },
  runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  problemRepo: {
    findById: vi.fn().mockResolvedValue({
      id: "prob_1",
      judgeConfig: { type: "standard" },
      checkerStorage: null,
      interactorStorage: null,
    }),
    withTx: () => ({ update: vi.fn() }),
  },
  problemWorkspaceFileRepo: {
    findByProblemId: vi.fn().mockResolvedValue([]),
    withTx: () => ({
      createMany: vi.fn(),
      deleteByProblemId: vi.fn(),
      findByProblemId: vi.fn().mockResolvedValue([]),
    }),
  },
  testcaseRepo: { withTx: () => ({ createMany: h.testcaseCreateMany }) },
  testcaseSetRepo: {
    findByProblemId: h.setsFindByProblemId,
    withTx: () => ({
      create: h.setCreate,
      deleteByProblemId: vi.fn(),
      findByProblemId: vi.fn().mockResolvedValue([]),
    }),
  },
}));

vi.mock("@nojv/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof Storage>()),
  putImmutableText: vi.fn(),
  getVerifiedText: vi.fn((_client: unknown, pointer: { key: string }) =>
    Promise.resolve(h.objects.get(pointer.key) ?? ""),
  ),
}));

vi.mock("../../../packages/application/src/shared/storage-singleton", () => ({
  storage: () => ({}),
}));
vi.mock("../../../packages/application/src/shared/storage-object-lifecycle", () => ({
  commitStoragePointerSwap: vi.fn(),
  guardStorageObjectWrites: vi.fn(),
}));

const { storagePointerFor } = await import("@nojv/storage");
const { exportBundle, importBundle } =
  await import("../../../packages/application/src/problem/bundle");
const { ConflictError } = await import("../../../packages/application/src/shared/errors");

const actor = { userId: "usr_author", username: "author", platformRole: "teacher" as const };

async function bundleWith(entries: Record<string, string>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) zip.file(name, content);
  return Buffer.from(await zip.generateAsync({ type: "nodebuffer" }));
}

const threeCases = {
  "testcases/0/input.txt": "a",
  "testcases/0/answer.txt": "A",
  "testcases/1/input.txt": "b",
  "testcases/1/answer.txt": "B",
  "testcases/2/input.txt": "c",
  "testcases/2/answer.txt": "C",
};

function createdSets() {
  return h.setCreate.mock.calls.map(([data]) => data as Record<string, unknown>);
}

function createdOrdinalsPerSet() {
  return h.testcaseCreateMany.mock.calls.map(([rows]) =>
    (rows as { ordinal: number; testcaseSetId: string }[]).map((row) => [
      row.testcaseSetId,
      row.ordinal,
    ]),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.objects.clear();
  h.setCreate.mockImplementation((data: { ordinal: number }) =>
    Promise.resolve({ id: `set_${String(data.ordinal)}` }),
  );
});

describe("problem bundle subtasks", () => {
  it("keeps one Imported subtask of weight 1 when the bundle has no subtasks.json", async () => {
    await importBundle(actor, "prob_1", await bundleWith(threeCases));

    expect(createdSets()).toEqual([
      expect.objectContaining({ name: "Imported", weight: 1, ordinal: 0, description: "" }),
    ]);
    expect(createdOrdinalsPerSet()).toEqual([
      [
        ["set_0", 1],
        ["set_0", 2],
        ["set_0", 3],
      ],
    ]);
  });

  it("restores subtask weights, descriptions and case order from subtasks.json", async () => {
    const result = await importBundle(
      actor,
      "prob_1",
      await bundleWith({
        ...threeCases,
        "subtasks.json": JSON.stringify([
          { weight: 60, description: "small", cases: [2, 0] },
          { weight: 40, description: "", cases: [1] },
        ]),
      }),
    );

    expect(result.testcaseCount).toBe(3);
    expect(createdSets()).toEqual([
      expect.objectContaining({
        name: "subtask #1",
        weight: 60,
        description: "small",
        ordinal: 0,
      }),
      expect.objectContaining({ name: "subtask #2", weight: 40, description: "", ordinal: 1 }),
    ]);
    const sha = (content: string) => storagePointerFor("k", Buffer.from(content)).sha256;
    const inputs = h.testcaseCreateMany.mock.calls.map(([batch]) =>
      (batch as { inputStorage: { sha256: string } }[]).map((row) => row.inputStorage.sha256),
    );
    expect(inputs).toEqual([[sha("c"), sha("a")], [sha("b")]]);
    expect(createdOrdinalsPerSet()).toEqual([
      [
        ["set_0", 1],
        ["set_0", 2],
      ],
      [["set_1", 1]],
    ]);
  });

  it.each([
    ["a case listed twice", [{ weight: 1, cases: [0, 0, 1, 2] }], /more than one subtask/],
    ["a case with no input", [{ weight: 1, cases: [0, 1, 2, 7] }], /case 7/],
    ["a case left out", [{ weight: 1, cases: [0, 1] }], /Case 2 is not in any subtask/],
    ["a negative weight", [{ weight: -1, cases: [0, 1, 2] }], /Invalid subtasks.json/],
  ])("rejects subtasks.json with %s", async (_label, subtasks, message) => {
    await expect(
      importBundle(
        actor,
        "prob_1",
        await bundleWith({ ...threeCases, "subtasks.json": JSON.stringify(subtasks) }),
      ),
    ).rejects.toThrow(message);
    expect(h.setCreate).not.toHaveBeenCalled();
  });

  it("keeps a case whose input is empty", async () => {
    const result = await importBundle(
      actor,
      "prob_1",
      await bundleWith({
        "testcases/0/input.txt": "",
        "testcases/0/answer.txt": "hello",
        "subtasks.json": JSON.stringify([{ weight: 100, cases: [0] }]),
      }),
    );

    expect(result.testcaseCount).toBe(1);
    expect(createdSets()).toEqual([expect.objectContaining({ weight: 100, ordinal: 0 })]);
    expect(createdOrdinalsPerSet()).toEqual([[["set_0", 1]]]);
  });

  it("checks that an in-use problem still awards points after the subtasks are replaced", async () => {
    h.assertInUseProblemAwardsPoints.mockRejectedValueOnce(
      new ConflictError(
        "Published or assigned problems need at least one subtask worth points.",
      ),
    );

    await expect(
      importBundle(
        actor,
        "prob_1",
        await bundleWith({
          ...threeCases,
          "subtasks.json": JSON.stringify([{ weight: 0, cases: [0, 1, 2] }]),
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(h.assertInUseProblemAwardsPoints).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ id: "prob_1" }),
    );
    expect(h.assertInUseProblemAwardsPoints.mock.invocationCallOrder[0]).toBeGreaterThan(
      h.setCreate.mock.invocationCallOrder[0] ?? Infinity,
    );
  });

  it("rejects subtasks.json that is not JSON", async () => {
    await expect(
      importBundle(actor, "prob_1", await bundleWith({ ...threeCases, "subtasks.json": "{" })),
    ).rejects.toThrow(/not valid JSON/);
  });

  it("exports each subtask's weight, description and cases in order", async () => {
    const pointer = (key: string, content: string) => {
      h.objects.set(key, content);
      return storagePointerFor(key, Buffer.from(content));
    };
    h.setsFindByProblemId.mockResolvedValue([
      {
        weight: 60,
        description: "small",
        testcases: [
          { inputStorage: pointer("i0", "a"), outputStorage: pointer("o0", "A") },
          { inputStorage: pointer("i1", "b"), outputStorage: null },
        ],
      },
      { weight: 0, description: "", testcases: [] },
      {
        weight: 40,
        description: "",
        testcases: [{ inputStorage: pointer("i2", "c"), outputStorage: pointer("o2", "C") }],
      },
    ]);

    const stream = await exportBundle(actor, "prob_1");
    const zip = await JSZip.loadAsync(await new Response(stream).arrayBuffer());
    const read = (name: string) => {
      const file = zip.file(name);
      if (!file) throw new Error(`${name} is missing`);
      return file.async("string");
    };

    expect(JSON.parse(await read("subtasks.json"))).toEqual([
      { weight: 60, description: "small", cases: [0, 1] },
      { weight: 40, description: "", cases: [2] },
    ]);
    expect(await read("testcases/2/input.txt")).toBe("c");
  });
});
