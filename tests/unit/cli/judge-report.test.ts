import { describe, expect, it } from "vitest";

import type { CaseOutcome } from "../../../packages/cli/src/judge/engine";
import {
  caseDetails,
  outputDiff,
  overallVerdict,
} from "../../../packages/cli/src/judge/report";

function outcome(overrides: Partial<CaseOutcome>): CaseOutcome {
  return {
    index: 1,
    name: "sample 1",
    verdict: "AC",
    judgedBy: "comparison",
    timeMs: 1,
    stdout: "",
    ...overrides,
  };
}

describe("output diff", () => {
  it("lists differing lines and a line-count mismatch", () => {
    expect(outputDiff("1\n2\n3\n", "1\n5\n")).toEqual([
      "line 2:",
      "  expected: 2",
      "  actual:   5",
      "line 3:",
      "  expected: 3",
      "  actual:   (no line)",
      "expected 3 lines, got 2",
    ]);
  });

  it("ignores trailing spaces, CRLF and trailing blank lines", () => {
    expect(outputDiff("a b\n\n", "a b  \r\n")).toEqual([
      "outputs differ only in whitespace or number format",
    ]);
  });

  it("shows at most ten differing lines", () => {
    const expected = Array.from({ length: 20 }, (_, i) => String(i)).join("\n");
    const actual = Array.from({ length: 20 }, (_, i) => `x${String(i)}`).join("\n");
    expect(outputDiff(expected, actual).filter((l) => l.startsWith("line "))).toHaveLength(10);
  });
});

describe("verdicts", () => {
  it("reports the first failing case like the web Test", () => {
    expect(overallVerdict([outcome({}), outcome({ verdict: "AC", judgedBy: null })])).toBe(
      "accepted",
    );
    expect(
      overallVerdict([outcome({}), outcome({ verdict: "TLE" }), outcome({ verdict: "WA" })]),
    ).toBe("time_limit_exceeded");
  });

  it("shows a diff only for compared wrong answers", () => {
    const compared = caseDetails([
      outcome({ verdict: "WA", expected: "3\n", stdout: "4\n", index: 2, name: "tests/a" }),
    ]);
    expect(compared).toEqual([
      "",
      "#2 tests/a: WA",
      "line 1:",
      "  expected: 3",
      "  actual:   4",
    ]);

    const checked = caseDetails([
      outcome({
        verdict: "WA",
        judgedBy: "checker",
        expected: "3\n",
        stdout: "4\n",
        checkerMessage: "too big",
      }),
    ]);
    expect(checked).toEqual(["", "#1 sample 1: WA", "checker: too big"]);
  });
});
