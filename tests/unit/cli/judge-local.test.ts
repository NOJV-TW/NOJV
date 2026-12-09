import { describe, expect, it } from "vitest";

import {
  compileSolution,
  judgeCases,
  type JudgeCase,
} from "../../../packages/cli/src/judge/engine";
import { loadEngine } from "../../../packages/cli/src/judge/runtime";

const cases: JudgeCase[] = [
  { index: 1, name: "sample 1", input: "1 2\n", expected: "3\n" },
  { index: 2, name: "sample 2", input: "40 2\n", expected: "42\n" },
];

const solutions = [
  {
    language: "cpp" as const,
    source:
      "#include <bits/stdc++.h>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<'\\n';}\n",
  },
  { language: "python" as const, source: "a, b = map(int, input().split())\nprint(a + b)\n" },
];

describe.skipIf(process.env.NOJV_CLI_JUDGE_TEST !== "1")("local judging with WASM-OJ", () => {
  it(
    "compiles and runs a C++ and a Python sample",
    async () => {
      const { engine, pchHeader } = await loadEngine(["cpp", "python"], (text) => {
        process.stderr.write(`${text}\n`);
      });
      try {
        for (const { language, source } of solutions) {
          const build = await compileSolution(engine, pchHeader, {
            language,
            source,
            name: "nojv judge test",
          });
          if (!build.ok) throw new Error(build.diagnostics);
          const outcomes = await judgeCases(
            engine,
            build.artifact,
            cases,
            { language, timeLimitMs: 1000, memoryLimitMb: 256, env: {} },
            { type: "standard", compare: {} },
          );
          expect(outcomes.map((o) => [o.verdict, o.stdout])).toEqual([
            ["AC", "3\n"],
            ["AC", "42\n"],
          ]);
        }
        const wrong = await compileSolution(engine, pchHeader, {
          language: "python",
          source: "print(0)\n",
          name: "nojv judge test",
        });
        if (!wrong.ok) throw new Error(wrong.diagnostics);
        const [outcome] = await judgeCases(
          engine,
          wrong.artifact,
          cases.slice(0, 1),
          { language: "python", timeLimitMs: 1000, memoryLimitMb: 256, env: {} },
          { type: "standard", compare: {} },
        );
        expect(outcome?.verdict).toBe("WA");
      } finally {
        engine.dispose();
      }
    },
    20 * 60_000,
  );
});
