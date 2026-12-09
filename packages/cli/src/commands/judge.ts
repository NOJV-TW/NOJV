import path from "node:path";

import type { Language, LocalRunLimits } from "@nojv/core";

import type { Command, Context } from "../lib/command";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { findWorkspace, LANGUAGE_FILES, readSource } from "../lib/workspace";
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

function parseLimit(
  raw: string | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new UsageError(`--${name} must be an integer from ${String(min)} to ${String(max)}.`);
  }
  return value;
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

function isLanguage(value: string): value is Language {
  return value in LANGUAGE_FILES;
}

export const judgeCommands: Command[] = [
  {
    path: ["test"],
    summary: "Run the samples and tests/*.in in this workspace locally",
    usage: "[--file <path>] [--language <lang>] [--case <n>]",
    options: {
      file: { type: "string" },
      language: { type: "string" },
      case: { type: "string" },
    },
    async run(ctx, values) {
      const { root, workspace } = await findWorkspace(ctx.cwd);
      const requested = values.language as string | undefined;
      if (requested !== undefined && !isLanguage(requested)) {
        throw new UsageError(
          `Unknown language: ${requested}. Use one of ${Object.keys(LANGUAGE_FILES).join(", ")}.`,
        );
      }
      const fileFlag = values.file as string | undefined;
      const language =
        requested ?? (fileFlag ? languageForFile(fileFlag) : null) ?? workspace.language;
      const file = fileFlag ?? (requested ? LANGUAGE_FILES[requested] : workspace.sourceFile);
      const source = await readSource(root, workspace, file);
      const cases = selectCase(
        await workspaceCases(root, workspace.samples),
        values.case as string | undefined,
      );
      if (cases.length === 0) {
        throw new CliError(
          "This problem has no samples. Add tests/<name>.in and <name>.out to the workspace.",
          EXIT.usage,
          "no_testcases",
        );
      }
      const result = await withEngine(ctx, [language], (loaded) =>
        judgeSolution(
          ctx,
          loaded,
          { file, language, source },
          cases,
          {
            timeLimitMs: workspace.timeLimitMs,
            memoryLimitMb: workspace.memoryLimitMb,
            env: {},
          },
          { type: "standard", compare: {} },
        ),
      );
      printSolution(ctx, result);
      if (result.verdict !== "accepted") ctx.exitCode = EXIT.error;
      return result;
    },
  },
  {
    path: ["problems", "check"],
    summary: "Run a problem's reference solutions against its test cases locally",
    usage:
      "[dir] [--solution <file>]... [--time-limit <ms>] [--memory-limit <mb>] [--case <n>]",
    options: {
      solution: { type: "string", multiple: true },
      "time-limit": { type: "string" },
      "memory-limit": { type: "string" },
      case: { type: "string" },
    },
    async run(ctx, values, positionals) {
      if (positionals.length > 1) throw new UsageError("Pass at most one problem directory.");
      const dir = path.resolve(ctx.cwd, positionals[0] ?? ".");
      const limits = {
        timeLimitMs: parseLimit(
          values["time-limit"] as string | undefined,
          "time-limit",
          100,
          30_000,
          1_000,
        ),
        memoryLimitMb: parseLimit(
          values["memory-limit"] as string | undefined,
          "memory-limit",
          16,
          1_024,
          256,
        ),
        env: {},
      };
      const bundle = await readBundleDirectory(
        dir,
        (values.solution as string[] | undefined) ?? [],
      );
      if (bundle.solutions.length === 0) {
        throw new CliError(
          `No reference solutions. Put them in ${path.join(dir, "solutions")} or pass --solution <file>.`,
          EXIT.usage,
          "no_solutions",
        );
      }
      const cases = selectCase(bundle.cases, values.case as string | undefined);
      const judgeFile = bundle.interactor ?? bundle.checker;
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
        let program: JudgeProgram = { type: "standard", compare: {} };
        if (judgeFile) {
          ctx.info(`Compiling ${judgeFile.file}...`);
          const role = bundle.interactor ? "interactor" : "checker";
          const built = await compileJudgeProgram(loaded.engine, loaded.pchHeader, {
            role,
            language: judgeFile.language,
            source: judgeFile.source,
          });
          if (!built.ok) {
            throw new CliError(
              `${judgeFile.file} does not compile:\n${built.diagnostics}`,
              EXIT.error,
              "judge_program_compile_error",
            );
          }
          program = bundle.interactor
            ? { type: "interactive", artifact: built.artifact }
            : { type: "checker", artifact: built.artifact };
        }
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
