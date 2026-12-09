import { table } from "../lib/format";
import type { CaseOutcome, CaseVerdict } from "./engine";

const VERDICT_NAMES: Record<Exclude<CaseVerdict, "AC">, string> = {
  WA: "wrong_answer",
  TLE: "time_limit_exceeded",
  MLE: "memory_limit_exceeded",
  RE: "runtime_error",
  SE: "system_error",
};

const MAX_DIFF_LINES = 10;
const MAX_SHOWN_CHARS = 2_000;

export function overallVerdict(cases: readonly CaseOutcome[]): string {
  const failed = cases.find((c) => c.verdict !== "AC");
  return failed ? VERDICT_NAMES[failed.verdict as Exclude<CaseVerdict, "AC">] : "accepted";
}

function lines(text: string): string[] {
  const result = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd());
  while (result.length > 0 && result.at(-1) === "") result.pop();
  return result;
}

function clip(text: string): string {
  return text.length > MAX_SHOWN_CHARS ? `${text.slice(0, MAX_SHOWN_CHARS)}...` : text;
}

export function outputDiff(expected: string, actual: string): string[] {
  const want = lines(expected);
  const got = lines(actual);
  const out: string[] = [];
  const total = Math.max(want.length, got.length);
  let shown = 0;
  for (let i = 0; i < total && shown < MAX_DIFF_LINES; i++) {
    if (want[i] === got[i]) continue;
    out.push(`line ${String(i + 1)}:`);
    out.push(`  expected: ${want[i] === undefined ? "(no line)" : clip(want[i] ?? "")}`);
    out.push(`  actual:   ${got[i] === undefined ? "(no line)" : clip(got[i] ?? "")}`);
    shown++;
  }
  if (want.length !== got.length) {
    out.push(`expected ${String(want.length)} lines, got ${String(got.length)}`);
  }
  if (out.length === 0) out.push("outputs differ only in whitespace or number format");
  return out;
}

function memory(kb: number | undefined): string {
  if (kb === undefined) return "-";
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${String(kb)} KB`;
}

export function caseTable(cases: readonly CaseOutcome[]): string {
  return table(
    cases.map((c) => ({
      "#": c.index,
      case: c.name,
      verdict: c.verdict === "AC" && c.judgedBy === null ? "OK (not judged)" : c.verdict,
      time: `${String(c.timeMs)} ms`,
      memory: memory(c.memoryKb),
    })),
    ["#", "case", "verdict", "time", "memory"],
  );
}

export function caseDetails(cases: readonly CaseOutcome[]): string[] {
  const out: string[] = [];
  for (const c of cases) {
    if (c.verdict === "AC") continue;
    out.push("", `#${String(c.index)} ${c.name}: ${c.verdict}`);
    if (c.checkerMessage) out.push(`checker: ${clip(c.checkerMessage)}`);
    if (c.judgedBy === "comparison" && c.verdict === "WA" && c.expected !== undefined) {
      out.push(...outputDiff(c.expected, c.stdout));
    }
    if (c.stderr) out.push(`stderr:\n${clip(c.stderr)}`);
  }
  return out;
}
