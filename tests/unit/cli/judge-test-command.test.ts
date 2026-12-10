import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { judgeCommands } from "../../../packages/cli/src/commands/judge";
import type { JudgeCase } from "../../../packages/cli/src/judge/engine";
import { StubContext } from "./stub-context";

const engine = vi.hoisted(() => ({
  loadEngine: vi.fn(),
  compileSolution: vi.fn(),
  compileJudgeProgram: vi.fn(),
  judgeCases: vi.fn(),
}));

vi.mock("../../../packages/cli/src/judge/runtime", () => ({
  loadEngine: engine.loadEngine,
}));

vi.mock("../../../packages/cli/src/judge/engine", () => ({
  compileSolution: engine.compileSolution,
  compileJudgeProgram: engine.compileJudgeProgram,
  judgeCases: engine.judgeCases,
}));

let root: string;

const context = { type: "assignment", assessmentId: "a1", courseId: "c1" } as const;

async function put(file: string, content: string) {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), content);
}

async function workspace(fields: Record<string, unknown> = {}) {
  await put(
    ".nojv/workspace.json",
    JSON.stringify({
      version: 1,
      url: "http://localhost:5173",
      problemId: "p1",
      displayId: 1,
      title: "A + B",
      context,
      language: "python",
      sourceFile: "main.py",
      timeLimitMs: 1000,
      memoryLimitMb: 256,
      samples: [{ input: "1 2\n", output: "3\n" }],
      ...fields,
    }),
  );
  await put("main.py", "print(3)\n");
}

function test(values: Record<string, string> = {}, stub?: unknown, cwd = root) {
  const command = judgeCommands.find((c) => c.path.join(" ") === "test");
  if (!command) throw new Error("no test command");
  return command.run(new StubContext(cwd, stub), values, []) as Promise<
    Record<string, unknown>
  >;
}

function judgeProgramClient(role: "checker" | "interactor") {
  const judgeProgram = vi.fn(async () => ({
    role,
    language: "cpp",
    source: `// ${role}`,
    sha256: "0".repeat(64),
  }));
  return { judgeProgram, client: { problems: { judgeProgram } } };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "nojv-cli-test-"));
  engine.loadEngine.mockResolvedValue({ engine: { dispose: vi.fn() }, pchHeader: "PCH" });
  engine.compileSolution.mockResolvedValue({ ok: true, artifact: { solution: true } });
  engine.compileJudgeProgram.mockImplementation(
    async (_engine: unknown, _pch: string, program: { role: string }) => ({
      ok: true,
      artifact: { program: program.role },
    }),
  );
  engine.judgeCases.mockImplementation(
    async (_engine: unknown, _artifact: unknown, cases: JudgeCase[]) =>
      cases.map((c) => ({
        index: c.index,
        name: c.name,
        verdict: "AC",
        judgedBy: "comparison",
        timeMs: 1,
        stdout: c.expected ?? "",
      })),
  );
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("nojv test", () => {
  it("compares output on a standard problem without asking the server", async () => {
    await workspace();
    const result = await test();
    expect(result).toMatchObject({
      judgeType: "standard",
      verdict: "accepted",
      file: "main.py",
      language: "python",
      passed: 1,
      total: 1,
    });
    expect(engine.loadEngine).toHaveBeenCalledWith(["python"], expect.any(Function));
    expect(engine.compileJudgeProgram).not.toHaveBeenCalled();
    expect(engine.judgeCases).toHaveBeenCalledWith(
      expect.anything(),
      { solution: true },
      [{ index: 1, name: "sample 1", input: "1 2\n", expected: "3\n" }],
      { timeLimitMs: 1000, memoryLimitMb: 256, env: {}, language: "python" },
      { type: "standard", compare: {} },
    );
  });

  it("compares with the problem's compare options recorded in the workspace", async () => {
    const compare = { caseSensitive: false, floatTolerance: 0.001 };
    await workspace({ compare });
    await test();
    expect(engine.judgeCases).toHaveBeenCalledWith(
      expect.anything(),
      { solution: true },
      expect.any(Array),
      expect.any(Object),
      { type: "standard", compare },
    );
  });

  it("refuses an Advanced workspace with exit 2", async () => {
    await workspace({ requiredPaths: ["main.py"] });
    await expect(test()).rejects.toMatchObject({
      code: "advanced_test_web_only",
      exitCode: 2,
    });
    expect(engine.loadEngine).not.toHaveBeenCalled();
  });

  it.each([
    ["checker", "checker", "checker"],
    ["interactive", "interactor", "interactive"],
  ] as const)(
    "fetches and compiles the %s program and judges with it",
    async (judgeType, role, programType) => {
      await workspace({ judgeType });
      const { judgeProgram, client } = judgeProgramClient(role);
      const result = await test({}, client);
      expect(result).toMatchObject({ judgeType, verdict: "accepted" });
      expect(judgeProgram).toHaveBeenCalledWith({ id: "p1", context });
      expect(engine.loadEngine).toHaveBeenCalledWith(["python", "cpp"], expect.any(Function));
      expect(engine.compileJudgeProgram).toHaveBeenCalledWith(
        expect.anything(),
        "PCH",
        expect.objectContaining({ role, language: "cpp", source: `// ${role}` }),
      );
      expect(engine.judgeCases).toHaveBeenCalledWith(
        expect.anything(),
        { solution: true },
        expect.any(Array),
        expect.any(Object),
        { type: programType, artifact: { program: role } },
      );
    },
  );

  it("fails with judge_program_compile_error when the checker does not compile", async () => {
    await workspace({ judgeType: "checker" });
    engine.compileJudgeProgram.mockResolvedValue({ ok: false, diagnostics: "bad checker" });
    await expect(test({}, judgeProgramClient("checker").client)).rejects.toMatchObject({
      code: "judge_program_compile_error",
      message: expect.stringContaining("bad checker"),
    });
    expect(engine.judgeCases).not.toHaveBeenCalled();
  });

  it("compiles every file of a multi-file workspace with the entry as the source", async () => {
    await workspace({
      editableFiles: ["main.py"],
      workspaceFiles: ["main.py", "iolib.py", "lib/util.py"],
    });
    await put("iolib.py", "def read(): pass\n");
    await put("lib/util.py", "X = 1\n");
    await test();
    expect(engine.compileSolution).toHaveBeenCalledWith(expect.anything(), "PCH", {
      language: "python",
      source: "print(3)\n",
      files: { "iolib.py": "def read(): pass\n", "lib/util.py": "X = 1\n" },
      name: "nojv main.py",
    });
  });

  it("falls back to the editable files when the workspace lists no read-only files", async () => {
    await workspace({ editableFiles: ["main.py", "helper.py"] });
    await put("helper.py", "Y = 2\n");
    await test();
    expect(engine.compileSolution).toHaveBeenCalledWith(
      expect.anything(),
      "PCH",
      expect.objectContaining({ files: { "helper.py": "Y = 2\n" } }),
    );
  });

  it("tests --file relative to the current directory on its own", async () => {
    await workspace({ workspaceFiles: ["main.py", "iolib.py"] });
    await put("iolib.py", "def read(): pass\n");
    await put("sub/alt.py", "print(4)\n");
    const result = await test({ file: "alt.py" }, undefined, path.join(root, "sub"));
    expect(result).toMatchObject({ file: path.join("sub", "alt.py"), language: "python" });
    expect(engine.compileSolution).toHaveBeenCalledWith(expect.anything(), "PCH", {
      language: "python",
      source: "print(4)\n",
      name: "nojv alt.py",
    });
  });

  it("reports a failing case with exit 1 and refuses a workspace without cases", async () => {
    await workspace();
    engine.judgeCases.mockResolvedValue([
      {
        index: 1,
        name: "sample 1",
        verdict: "WA",
        judgedBy: "comparison",
        timeMs: 1,
        stdout: "4\n",
      },
    ]);
    const command = judgeCommands.find((c) => c.path.join(" ") === "test");
    const ctx = new StubContext(root, undefined);
    await expect(command?.run(ctx, {}, [])).resolves.toMatchObject({ passed: 0 });
    expect(ctx.exitCode).toBe(1);
    await workspace({ samples: [] });
    await expect(test()).rejects.toMatchObject({ code: "no_testcases", exitCode: 2 });
  });
});
