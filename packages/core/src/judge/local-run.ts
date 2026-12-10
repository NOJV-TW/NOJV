import {
  DEFAULT_MAX_MEMORY_MB,
  DEFAULT_MEMORY_HEADROOM_MB,
  MAX_EXECUTION_OUTPUT_BYTES,
  executionWallTimeLimitMs,
  resolveContainerMemoryMb,
  validatorTimeoutMs,
} from "../sandbox";
import type { Language } from "../types";
import { withCppPlatformHeaders } from "./cpp-standard-header";
import { formatJudgeOutput } from "./judge-output";
import { effectiveTimeLimitMs } from "./time-factor";
import { wasmOjTerminationVerdict } from "./wasm-oj-verdict";

export const LOCAL_RUN_OUTPUT_LIMITS = {
  outputLimitBytes: MAX_EXECUTION_OUTPUT_BYTES,
  filesystemWriteLimitBytes: 64 * 1024 * 1024,
  filesystemEntryLimit: 4096,
};
export const CHECKER_TEAM_MESSAGE_PATH = "/judge/feedback/teammessage.txt";
export const INTERACTION_TRANSCRIPT_BYTES = 64 * 1024;

const C_CPP_STACK_SIZE_BYTES = 8 * 1024 * 1024;
const JUDGE_PROGRAM_ARGS = ["/judge/input", "/judge/answer", "/judge/feedback"];
const CHECKER_MEMORY_LIMIT_BYTES = 512 * 1024 * 1024;
const MIN_INTERACTIVE_WALL_LIMIT_MS = 3_000;

export interface LocalRunLimits {
  language: Language;
  timeLimitMs: number;
  memoryLimitMb: number;
  env: Record<string, string>;
}

export interface LocalRunResult {
  code: number;
  stdout: string;
  stderr: string;
  termination: string;
  trapMessage?: string | undefined;
  metrics: { logicalTimeNs: number | null; memoryBytes: number | null };
}

export interface LocalCaseRun {
  verdict: ReturnType<typeof wasmOjTerminationVerdict>;
  stdout: string;
  stderr?: string;
  timeMs: number;
  memoryKb?: number;
  exitCode: number;
  termination: string;
}

interface LocalBuildDiagnostics {
  stdout: string;
  stderr: string;
  diagnostics: readonly {
    severity: string;
    file: string;
    line: number;
    column: number;
    message: string;
  }[];
}

export function localCompileOptions(language: string): { stackSizeBytes?: number } {
  return language === "c" || language === "cpp"
    ? { stackSizeBytes: C_CPP_STACK_SIZE_BYTES }
    : {};
}

export function localSolutionFiles(
  language: Language,
  files: Record<string, string>,
  pchHeader: string,
): Record<string, string> {
  return language === "cpp" ? withCppPlatformHeaders(files, pchHeader) : files;
}

export function localRunOptions(stdin: string, limits: LocalRunLimits) {
  return {
    stdin,
    env: limits.env,
    resources: {
      logicalTimeLimitMs: effectiveTimeLimitMs(limits.timeLimitMs, limits.language),
      memoryLimitBytes: limits.memoryLimitMb * 1024 * 1024,
      ...LOCAL_RUN_OUTPUT_LIMITS,
    },
  };
}

export function localCheckerRunOptions({
  input,
  answer,
  output,
  timeLimitMs,
}: {
  input: string;
  answer: string;
  output: string;
  timeLimitMs: number;
}) {
  const timeoutMs = validatorTimeoutMs(timeLimitMs);
  return {
    args: JUDGE_PROGRAM_ARGS,
    stdin: output,
    files: {
      "/judge/input": input,
      "/judge/answer": answer,
      "/judge/feedback/.keep": "",
    },
    outputPaths: [CHECKER_TEAM_MESSAGE_PATH],
    resources: {
      logicalTimeLimitMs: timeoutMs,
      memoryLimitBytes: CHECKER_MEMORY_LIMIT_BYTES,
      wallTimeLimitMs: executionWallTimeLimitMs(timeoutMs),
      ...LOCAL_RUN_OUTPUT_LIMITS,
    },
  };
}

export function localInteractOptions(interactorInput: string, limits: LocalRunLimits) {
  const timeLimitMs = effectiveTimeLimitMs(limits.timeLimitMs, limits.language);
  const wallTimeLimitMs = Math.max(MIN_INTERACTIVE_WALL_LIMIT_MS, 3 * timeLimitMs);
  const interactorMemoryMb = resolveContainerMemoryMb(limits.memoryLimitMb, {
    defaultMemoryMb: limits.memoryLimitMb,
    headroomMb: DEFAULT_MEMORY_HEADROOM_MB,
    maxMemoryMb: DEFAULT_MAX_MEMORY_MB,
  });
  return {
    contestant: {
      env: limits.env,
      resources: {
        logicalTimeLimitMs: timeLimitMs,
        memoryLimitBytes: limits.memoryLimitMb * 1024 * 1024,
        wallTimeLimitMs,
        ...LOCAL_RUN_OUTPUT_LIMITS,
      },
    },
    interactor: {
      args: JUDGE_PROGRAM_ARGS,
      files: {
        "/judge/input": interactorInput,
        "/judge/answer": "",
        "/judge/feedback/.keep": "",
      },
      resources: {
        logicalTimeLimitMs: validatorTimeoutMs(timeLimitMs),
        memoryLimitBytes: interactorMemoryMb * 1024 * 1024,
        wallTimeLimitMs,
        ...LOCAL_RUN_OUTPUT_LIMITS,
      },
    },
  };
}

export function localTerminationFeedback(
  termination: string,
  exitCode: number,
  trapMessage?: string,
): string | undefined {
  switch (termination) {
    case "instruction-limit":
    case "logical-time-limit":
    case "wall-time-limit":
      return "Time limit exceeded.";
    case "memory-limit":
      return "Memory limit exceeded.";
    case "output-limit":
      return "Output limit exceeded.";
    case "filesystem-limit":
      return "Filesystem limit exceeded.";
    case "trap":
      return trapMessage?.length ? trapMessage : "Runtime trap.";
    default:
      return exitCode === 0 ? undefined : `Process exited with code ${String(exitCode)}.`;
  }
}

export function localCaseRun(run: LocalRunResult): LocalCaseRun {
  const diagnostic =
    run.stderr.length > 0
      ? run.stderr
      : localTerminationFeedback(run.termination, run.code, run.trapMessage);
  return {
    verdict: wasmOjTerminationVerdict(run.termination, run.code),
    stdout: run.stdout,
    ...(diagnostic ? { stderr: formatJudgeOutput(diagnostic).slice(0, 100_000) } : {}),
    timeMs: Math.max(0, Math.ceil((run.metrics.logicalTimeNs ?? 0) / 1_000_000)),
    ...(run.metrics.memoryBytes != null
      ? { memoryKb: Math.max(0, Math.ceil(run.metrics.memoryBytes / 1024)) }
      : {}),
    exitCode: run.code,
    termination: run.termination,
  };
}

export function localCompileFeedback(build: LocalBuildDiagnostics): string {
  const diagnostics = build.diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map(
      (diagnostic) =>
        `${diagnostic.file}:${String(diagnostic.line)}:${String(diagnostic.column)}: ${diagnostic.message}`,
    )
    .join("\n");
  return formatJudgeOutput(
    build.stderr || build.stdout || diagnostics || "Compilation failed.",
  ).slice(0, 10_000);
}
