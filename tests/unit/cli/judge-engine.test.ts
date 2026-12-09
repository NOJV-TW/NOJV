import { describe, expect, it, vi } from "vitest";

import { CHECKER_TEAM_MESSAGE_PATH } from "@nojv/core";

import {
  compileSolution,
  judgeCases,
  type LocalEngine,
} from "../../../packages/cli/src/judge/engine";

const limits = { language: "cpp" as const, timeLimitMs: 1000, memoryLimitMb: 256, env: {} };
const solution = { id: "solution" };
const checker = { id: "checker" };

function run(stdout: string, extra: Record<string, unknown> = {}) {
  return {
    code: 0,
    stdout,
    stderr: "",
    termination: "exited",
    metrics: { logicalTimeNs: 2_500_000, memoryBytes: 4096 },
    files: {},
    ...extra,
  };
}

function fakeEngine(runs: ReturnType<typeof run>[]): LocalEngine {
  const queue = [...runs];
  return {
    compile: vi.fn(),
    run: vi.fn(() => Promise.resolve(queue.shift() ?? run(""))),
    interact: vi.fn(),
    dispose: vi.fn(),
  };
}

describe("local judging without a toolchain", () => {
  it("compares tokens like the web Test and leaves cases without an answer unjudged", async () => {
    const engine = fakeEngine([run("3 \n"), run("5\n"), run("anything")]);
    const outcomes = await judgeCases(
      engine,
      solution,
      [
        { index: 1, name: "a", input: "1 2", expected: "3" },
        { index: 2, name: "b", input: "2 2", expected: "4" },
        { index: 3, name: "c", input: "x" },
      ],
      limits,
      { type: "standard", compare: {} },
    );
    expect(outcomes.map((o) => [o.verdict, o.judgedBy, o.timeMs, o.memoryKb])).toEqual([
      ["AC", "comparison", 3, 4],
      ["WA", "comparison", 3, 4],
      ["AC", null, 3, 4],
    ]);
    expect(engine.run).toHaveBeenCalledWith(solution, {
      stdin: "1 2",
      env: {},
      resources: expect.objectContaining({
        logicalTimeLimitMs: 1000,
        memoryLimitBytes: 256 * 1024 * 1024,
      }),
    });
  });

  it("applies the problem's float tolerance", async () => {
    const outcomes = await judgeCases(
      fakeEngine([run("0.3333\n")]),
      solution,
      [{ index: 1, name: "a", input: "", expected: "0.33333333" }],
      limits,
      { type: "standard", compare: { floatTolerance: 1e-3 } },
    );
    expect(outcomes[0]?.verdict).toBe("AC");
  });

  it("does not compare a run that failed", async () => {
    const outcomes = await judgeCases(
      fakeEngine([run("", { code: 1, stderr: "boom" })]),
      solution,
      [{ index: 1, name: "a", input: "", expected: "" }],
      limits,
      { type: "standard", compare: {} },
    );
    expect(outcomes[0]).toMatchObject({ verdict: "RE", judgedBy: null, stderr: "boom" });
  });

  it("asks the checker with input, answer and output and reports its message", async () => {
    const engine = fakeEngine([
      run("7\n"),
      run("", {
        code: 43,
        files: { [CHECKER_TEAM_MESSAGE_PATH]: new TextEncoder().encode("7 is odd") },
      }),
    ]);
    const outcomes = await judgeCases(
      engine,
      solution,
      [{ index: 1, name: "a", input: "5", expected: "6" }],
      limits,
      { type: "checker", artifact: checker },
    );
    expect(outcomes[0]).toMatchObject({
      verdict: "WA",
      judgedBy: "checker",
      checkerMessage: "7 is odd",
    });
    expect(engine.run).toHaveBeenLastCalledWith(
      checker,
      expect.objectContaining({
        stdin: "7\n",
        files: expect.objectContaining({ "/judge/input": "5", "/judge/answer": "6" }),
      }),
    );
  });

  it("reports compiler diagnostics when the build fails", async () => {
    const engine = fakeEngine([]);
    vi.mocked(engine.compile).mockResolvedValue({
      success: false,
      stdout: "",
      stderr: "\u001b[31merror:\u001b[0m /project/main.cpp:1:1: expected ';'",
      diagnostics: [],
    });
    await expect(
      compileSolution(engine, "", { language: "cpp", source: "int main(){}", name: "t" }),
    ).resolves.toEqual({ ok: false, diagnostics: "error: main.cpp:1:1: expected ';'" });
  });
});
