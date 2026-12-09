import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { JudgeScriptLanguage, Language } from "@nojv/core";

import { CliError, EXIT, UsageError } from "../lib/errors";
import type { WorkspaceSample } from "../lib/workspace";
import type { JudgeCase } from "./engine";

const LANGUAGE_BY_EXTENSION: Record<string, Language> = {
  c: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  go: "go",
  java: "java",
  js: "javascript",
  mjs: "javascript",
  py: "python",
  rs: "rust",
  ts: "typescript",
};

const JUDGE_PROGRAM_LANGUAGE: Record<string, JudgeScriptLanguage> = {
  cpp: "cpp",
  py: "python",
};

export interface SourceFile {
  file: string;
  language: Language;
  source: string;
}

export interface JudgeProgramFile {
  file: string;
  language: JudgeScriptLanguage;
  source: string;
}

export interface BundleDirectory {
  cases: JudgeCase[];
  checker: JudgeProgramFile | null;
  interactor: JudgeProgramFile | null;
  solutions: SourceFile[];
}

const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export function languageForFile(file: string): Language | null {
  return LANGUAGE_BY_EXTENSION[path.extname(file).slice(1).toLowerCase()] ?? null;
}

async function readOptional(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function listFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .map((e) => e.name)
      .sort(byName);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function listDirectories(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort(byName);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function workspaceCases(
  root: string,
  samples: readonly WorkspaceSample[],
): Promise<JudgeCase[]> {
  const cases: JudgeCase[] = samples.map((sample, i) => ({
    index: i + 1,
    name: `sample ${String(i + 1)}`,
    input: sample.input,
    expected: sample.output,
  }));
  const testsDir = path.join(root, "tests");
  for (const file of await listFiles(testsDir)) {
    if (path.extname(file) !== ".in") continue;
    const base = file.slice(0, -3);
    cases.push({
      index: cases.length + 1,
      name: `tests/${base}`,
      input: await readFile(path.join(testsDir, file), "utf8"),
      expected: await readOptional(path.join(testsDir, `${base}.out`)),
    });
  }
  return cases;
}

export function selectCase(cases: JudgeCase[], raw: string | undefined): JudgeCase[] {
  if (raw === undefined) return cases;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > cases.length) {
    throw new UsageError(`--case must be between 1 and ${String(cases.length)}.`);
  }
  return cases.slice(n - 1, n);
}

async function judgeProgramFile(
  dir: string,
  role: "checker" | "interactor",
): Promise<JudgeProgramFile | null> {
  for (const [ext, language] of Object.entries(JUDGE_PROGRAM_LANGUAGE)) {
    const file = `${role}.${ext}`;
    const source = await readOptional(path.join(dir, file));
    if (source !== undefined) return { file, language, source };
  }
  return null;
}

async function readSolution(file: string, display: string): Promise<SourceFile> {
  const language = languageForFile(file);
  if (!language) {
    throw new UsageError(`Cannot tell the language of ${display} from its extension.`);
  }
  const source = await readOptional(file);
  if (source === undefined) throw new UsageError(`Cannot read ${display}.`);
  return { file: display, language, source };
}

export async function readBundleDirectory(
  dir: string,
  solutionFiles: readonly string[],
): Promise<BundleDirectory> {
  const cases: JudgeCase[] = [];
  for (const index of await listDirectories(path.join(dir, "testcases"))) {
    if (!/^\d+$/.test(index)) continue;
    const caseDir = path.join(dir, "testcases", index);
    const input = await readOptional(path.join(caseDir, "input.txt"));
    if (!input) continue;
    cases.push({
      index: cases.length + 1,
      name: `testcases/${index}`,
      input,
      expected: await readOptional(path.join(caseDir, "answer.txt")),
    });
  }
  if (cases.length === 0) {
    throw new CliError(
      `No test cases in ${dir}. A problem directory holds testcases/<n>/input.txt and answer.txt, as the problem bundle export does.`,
      EXIT.usage,
      "no_testcases",
    );
  }
  const solutions =
    solutionFiles.length > 0
      ? await Promise.all(solutionFiles.map((file) => readSolution(path.resolve(file), file)))
      : await Promise.all(
          (await listFiles(path.join(dir, "solutions")))
            .filter((file) => languageForFile(file) !== null)
            .map((file) =>
              readSolution(path.join(dir, "solutions", file), path.join("solutions", file)),
            ),
        );
  return {
    cases,
    checker: await judgeProgramFile(dir, "checker"),
    interactor: await judgeProgramFile(dir, "interactor"),
    solutions,
  };
}
