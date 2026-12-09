import {
  CHECKER_TEAM_MESSAGE_PATH,
  INTERACTION_TRANSCRIPT_BYTES,
  checkerCaseVerdict,
  compareStandard,
  entryFileNameFor,
  interactiveCaseVerdict,
  judgeProgramCompileInput,
  localCaseRun,
  localCheckerRunOptions,
  localCompileFeedback,
  localCompileOptions,
  localInteractOptions,
  localRunOptions,
  localSolutionFiles,
  truncateUtf8,
  type CompareOptions,
  type JudgeScriptLanguage,
  type Language,
  type LocalRunLimits,
  type LocalRunResult,
} from "@nojv/core";

export type BuildArtifact = object;

interface BuildResult {
  success: boolean;
  artifact?: BuildArtifact;
  stdout: string;
  stderr: string;
  diagnostics: {
    severity: string;
    file: string;
    line: number;
    column: number;
    message: string;
  }[];
}

interface RunResult extends LocalRunResult {
  files: Record<string, Uint8Array>;
}

export interface LocalEngine {
  compile(input: Record<string, unknown>, options?: { cache?: boolean }): Promise<BuildResult>;
  run(artifact: BuildArtifact, options: Record<string, unknown>): Promise<RunResult>;
  interact(
    contestant: BuildArtifact,
    interactor: BuildArtifact,
    options: Record<string, unknown>,
  ): Promise<{ contestant: RunResult; interactor: RunResult; contestantToInteractor: string }>;
  dispose(): void;
}

export type CaseVerdict = "AC" | "WA" | "TLE" | "MLE" | "RE" | "SE";

export interface JudgeCase {
  index: number;
  name: string;
  input: string;
  expected?: string | undefined;
}

export interface CaseOutcome {
  index: number;
  name: string;
  verdict: CaseVerdict;
  judgedBy: "comparison" | "checker" | "interactor" | null;
  timeMs: number;
  memoryKb?: number;
  stdout: string;
  expected?: string;
  stderr?: string;
  checkerMessage?: string;
}

export type CompileOutcome =
  { ok: true; artifact: BuildArtifact } | { ok: false; diagnostics: string };

export type JudgeProgram =
  | { type: "standard"; compare: CompareOptions }
  | { type: "checker"; artifact: BuildArtifact }
  | { type: "interactive"; artifact: BuildArtifact };

export async function compileSolution(
  engine: LocalEngine,
  pchHeader: string,
  { language, source, name }: { language: Language; source: string; name: string },
): Promise<CompileOutcome> {
  const entry = entryFileNameFor(language);
  const build = await engine.compile(
    {
      language,
      ...localCompileOptions(language),
      target: "wasip1",
      optimization: "release",
      entry,
      files: localSolutionFiles(language, { [entry]: source }, pchHeader),
      name,
    },
    { cache: true },
  );
  return build.success && build.artifact
    ? { ok: true, artifact: build.artifact }
    : { ok: false, diagnostics: localCompileFeedback(build) };
}

export async function compileJudgeProgram(
  engine: LocalEngine,
  pchHeader: string,
  program: { role: "checker" | "interactor"; language: JudgeScriptLanguage; source: string },
): Promise<CompileOutcome> {
  const build = await engine.compile(
    {
      ...judgeProgramCompileInput(program, pchHeader),
      ...localCompileOptions(program.language),
      target: "wasip1",
      optimization: "release",
      name: `nojv ${program.role}`,
    },
    { cache: true },
  );
  return build.success && build.artifact
    ? { ok: true, artifact: build.artifact }
    : { ok: false, diagnostics: localCompileFeedback(build) };
}

export async function judgeCases(
  engine: LocalEngine,
  artifact: BuildArtifact,
  cases: readonly JudgeCase[],
  limits: LocalRunLimits,
  program: JudgeProgram,
): Promise<CaseOutcome[]> {
  const outcomes: CaseOutcome[] = [];
  for (const testCase of cases) {
    outcomes.push(
      program.type === "interactive"
        ? await interactCase(engine, artifact, program.artifact, testCase, limits)
        : await runCase(engine, artifact, testCase, limits, program),
    );
  }
  return outcomes;
}

async function runCase(
  engine: LocalEngine,
  artifact: BuildArtifact,
  testCase: JudgeCase,
  limits: LocalRunLimits,
  program: Exclude<JudgeProgram, { type: "interactive" }>,
): Promise<CaseOutcome> {
  const run = localCaseRun(await engine.run(artifact, localRunOptions(testCase.input, limits)));
  const outcome: CaseOutcome = {
    index: testCase.index,
    name: testCase.name,
    verdict: run.verdict,
    judgedBy: null,
    timeMs: run.timeMs,
    ...(run.memoryKb !== undefined ? { memoryKb: run.memoryKb } : {}),
    stdout: run.stdout,
    ...(testCase.expected !== undefined ? { expected: testCase.expected } : {}),
    ...(run.stderr ? { stderr: run.stderr } : {}),
  };
  if (run.verdict !== "AC" || testCase.expected === undefined) return outcome;
  if (program.type === "standard") {
    const accepted = compareStandard(run.stdout, testCase.expected, program.compare);
    return { ...outcome, judgedBy: "comparison", verdict: accepted ? "AC" : "WA" };
  }
  const checked = await engine.run(
    program.artifact,
    localCheckerRunOptions({
      input: testCase.input,
      answer: testCase.expected,
      output: run.stdout,
      timeLimitMs: limits.timeLimitMs,
    }),
  );
  const teamMessage = checked.files[CHECKER_TEAM_MESSAGE_PATH];
  const judgement = checkerCaseVerdict(
    checked,
    teamMessage === undefined ? undefined : new TextDecoder().decode(teamMessage),
  );
  return {
    ...outcome,
    judgedBy: "checker",
    verdict: judgement.verdict,
    ...(judgement.teamMessage ? { checkerMessage: judgement.teamMessage } : {}),
  };
}

async function interactCase(
  engine: LocalEngine,
  contestant: BuildArtifact,
  interactor: BuildArtifact,
  testCase: JudgeCase,
  limits: LocalRunLimits,
): Promise<CaseOutcome> {
  const run = await engine.interact(
    contestant,
    interactor,
    localInteractOptions(testCase.input, limits),
  );
  const contestantRun = localCaseRun(run.contestant);
  return {
    index: testCase.index,
    name: testCase.name,
    verdict: interactiveCaseVerdict(run).verdict,
    judgedBy: "interactor",
    timeMs: contestantRun.timeMs,
    ...(contestantRun.memoryKb !== undefined ? { memoryKb: contestantRun.memoryKb } : {}),
    stdout: truncateUtf8(run.contestantToInteractor, INTERACTION_TRANSCRIPT_BYTES),
    ...(contestantRun.stderr ? { stderr: contestantRun.stderr } : {}),
  };
}
