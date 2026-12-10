import path from "node:path";

import type { CompareOptions, JudgeScriptLanguage, Language, LocalRunLimits } from "@nojv/core";

import { int, list, oneOf, str } from "../lib/args";
import type { Command, Context } from "../lib/command";
import { CliError, EXIT } from "../lib/errors";
import {
  findWorkspace,
  LANGUAGE_FILES,
  readSource,
  readWorkspaceFile,
  WORKSPACE_LANGUAGES,
} from "../lib/workspace";
import {
  languageForFile,
  readBundleDirectory,
  selectCase,
  workspaceCases,
  type SourceFile,
} from "../judge/cases";
import {
  compileJudgeProgram,
  compileSolution,
  judgeCases,
  type CaseOutcome,
  type JudgeCase,
  type JudgeProgram,
} from "../judge/engine";
import { caseDetails, caseTable, overallVerdict } from "../judge/report";
import { loadEngine, type LoadedEngine } from "../judge/runtime";

interface SolutionResult {
  file: string;
  language: Language;
  verdict: string;
  passed: number;
  total: number;
  compileError: string | null;
  cases: CaseOutcome[];
}

async function withEngine<T>(
  ctx: Context,
  languages: Language[],
  action: (loaded: LoadedEngine) => Promise<T>,
): Promise<T> {
  const loaded = await loadEngine(languages, (text) => ctx.info(text));
  try {
    return await action(loaded);
  } finally {
    loaded.engine.dispose();
  }
}

async function judgeSolution(
  ctx: Context,
  { engine, pchHeader }: LoadedEngine,
  solution: SourceFile,
  cases: JudgeCase[],
  limits: Omit<LocalRunLimits, "language">,
  program: JudgeProgram,
): Promise<SolutionResult> {
  ctx.info(`Compiling ${solution.file} (${solution.language})...`);
  const build = await compileSolution(engine, pchHeader, {
    language: solution.language,
    source: solution.source,
    ...(solution.files ? { files: solution.files } : {}),
    name: `nojv ${path.basename(solution.file)}`,
  });
  if (!build.ok) {
    return {
      file: solution.file,
      language: solution.language,
      verdict: "compile_error",
      passed: 0,
      total: cases.length,
      compileError: build.diagnostics,
      cases: [],
    };
  }
  ctx.info(`Running ${String(cases.length)} case${cases.length === 1 ? "" : "s"}...`);
  const outcomes = await judgeCases(
    engine,
    build.artifact,
    cases,
    { ...limits, language: solution.language },
    program,
  );
  return {
    file: solution.file,
    language: solution.language,
    verdict: overallVerdict(outcomes),
    passed: outcomes.filter((c) => c.verdict === "AC").length,
    total: cases.length,
    compileError: null,
    cases: outcomes,
  };
}

interface JudgeProgramSource {
  file: string;
  role: "checker" | "interactor";
  language: JudgeScriptLanguage;
  source: string;
}

async function buildJudgeProgram(
  ctx: Context,
  { engine, pchHeader }: LoadedEngine,
  program: JudgeProgramSource | null,
  compare: CompareOptions = {},
): Promise<JudgeProgram> {
  if (!program) return { type: "standard", compare };
  ctx.info(`Compiling ${program.file}...`);
  const built = await compileJudgeProgram(engine, pchHeader, program);
  if (!built.ok) {
    throw new CliError(
      `${program.file} does not compile:\n${built.diagnostics}`,
      EXIT.error,
      "judge_program_compile_error",
    );
  }
  return program.role === "interactor"
    ? { type: "interactive", artifact: built.artifact }
    : { type: "checker", artifact: built.artifact };
}

function printSolution(ctx: Context, result: SolutionResult): void {
  if (result.compileError !== null) {
    ctx.out(`${result.file}: compile error\n${result.compileError}`);
    return;
  }
  ctx.out(caseTable(result.cases));
  for (const line of caseDetails(result.cases)) ctx.out(line);
  ctx.out(
    `\n${result.file}: ${result.verdict} (${String(result.passed)}/${String(result.total)} passed)`,
  );
}

export const judgeCommands: Command[] = [
  {
    path: ["test"],
    summary:
      "Run the samples and tests/*.in in this workspace locally, judged as the server judges them",
    usage: "[--file <path>] [--language <lang>] [--case <n>]",
    options: {
      file: {
        type: "string",
        description:
          "Test this file (relative to the current directory) instead of the workspace source",
      },
      language: {
        type: "string",
        description: `Language of the file to test: ${WORKSPACE_LANGUAGES.join(", ")}`,
      },
      case: { type: "string", description: "Run only case N (1-based, samples first)" },
    },
    async run(ctx, values) {
      const { root, workspace } = await findWorkspace(ctx.cwd);
      if (workspace.requiredPaths) {
        throw new CliError(
          "Advanced problems are tested on the website; use `nojv submit` to judge this one.",
          EXIT.usage,
          "advanced_test_web_only",
        );
      }
      const requested = oneOf(values, "language", WORKSPACE_LANGUAGES);
      const fileFlag = str(values, "file");
      const target = fileFlag
        ? path.resolve(ctx.cwd, fileFlag)
        : requested
          ? path.join(root, LANGUAGE_FILES[requested])
          : undefined;
      const language =
        requested ?? (fileFlag ? languageForFile(fileFlag) : null) ?? workspace.language;
      const file = target ? path.relative(root, target) : workspace.sourceFile;
      const source = await readSource(root, workspace, target);
      const listed = target ? undefined : (workspace.workspaceFiles ?? workspace.editableFiles);
      const files = listed
        ? Object.fromEntries(
            await Promise.all(
              listed
                .filter((f) => f !== workspace.sourceFile)
                .map(async (f) => [f, await readWorkspaceFile(root, f)] as const),
            ),
          )
        : undefined;
      const cases = selectCase(
        await workspaceCases(root, workspace.samples),
        str(values, "case"),
      );
      if (cases.length === 0) {
        throw new CliError(
          "This problem has no samples. Add tests/<name>.in and <name>.out to the workspace.",
          EXIT.usage,
          "no_testcases",
        );
      }
      const judgeType = workspace.judgeType ?? "standard";
      const judgeProgram =
        judgeType === "standard"
          ? null
          : await (
              await ctx.client()
            ).problems.judgeProgram({ id: workspace.problemId, context: workspace.context });
      const result = await withEngine(
        ctx,
        [language, ...(judgeProgram ? [judgeProgram.language] : [])],
        async (loaded) =>
          judgeSolution(
            ctx,
            loaded,
            { file, language, source, ...(files ? { files } : {}) },
            cases,
            {
              timeLimitMs: workspace.timeLimitMs,
              memoryLimitMb: workspace.memoryLimitMb,
              env: {},
            },
            await buildJudgeProgram(
              ctx,
              loaded,
              judgeProgram && { ...judgeProgram, file: `the ${judgeProgram.role}` },
              workspace.compare,
            ),
          ),
      );
      printSolution(ctx, result);
      if (result.verdict !== "accepted") ctx.exitCode = EXIT.error;
      return { ...result, judgeType };
    },
  },
  {
    path: ["problems", "check"],
    summary: "Run a problem's reference solutions against its test cases locally",
    usage:
      "[<dir>] [--solution <file>...] [--time-limit <ms>] [--memory-limit <mb>] [--case <n>]",
    positionals: 1,
    options: {
      solution: {
        type: "string",
        multiple: true,
        description: "A reference solution to run (default: every file in <dir>/solutions)",
      },
      "time-limit": {
        type: "string",
        description: "Time limit per case in ms, 100 to 30000 (default 1000)",
      },
      "memory-limit": {
        type: "string",
        description: "Memory limit in MB, 16 to 1024 (default 256)",
      },
      case: { type: "string", description: "Run only case N (1-based)" },
    },
    async run(ctx, values, positionals) {
      const dir = path.resolve(ctx.cwd, positionals[0] ?? ".");
      const limits = {
        timeLimitMs: int(values, "time-limit", { min: 100, max: 30_000 }) ?? 1_000,
        memoryLimitMb: int(values, "memory-limit", { min: 16, max: 1_024 }) ?? 256,
        env: {},
      };
      const bundle = await readBundleDirectory(dir, list(values, "solution") ?? []);
      if (bundle.solutions.length === 0) {
        throw new CliError(
          `No reference solutions. Put them in ${path.join(dir, "solutions")} or pass --solution <file>.`,
          EXIT.usage,
          "no_solutions",
        );
      }
      const cases = selectCase(bundle.cases, str(values, "case"));
      const judgeFile = bundle.interactor
        ? { ...bundle.interactor, role: "interactor" as const }
        : bundle.checker
          ? { ...bundle.checker, role: "checker" as const }
          : null;
      const judgeType = bundle.interactor
        ? "interactive"
        : bundle.checker
          ? "checker"
          : "standard";
      const languages = [
        ...bundle.solutions.map((s) => s.language),
        ...(judgeFile ? [judgeFile.language] : []),
      ];
      const solutions = await withEngine(ctx, languages, async (loaded) => {
        const program = await buildJudgeProgram(ctx, loaded, judgeFile);
        const results: SolutionResult[] = [];
        for (const solution of bundle.solutions) {
          results.push(await judgeSolution(ctx, loaded, solution, cases, limits, program));
        }
        return results;
      });
      solutions.forEach((result, i) => {
        if (i > 0) ctx.out();
        printSolution(ctx, result);
      });
      const accepted = solutions.every((s) => s.verdict === "accepted");
      if (!accepted) ctx.exitCode = EXIT.error;
      return {
        verdict: accepted ? "accepted" : "rejected",
        judgeType,
        timeLimitMs: limits.timeLimitMs,
        memoryLimitMb: limits.memoryLimitMb,
        solutions,
      };
    },
  },
];
