import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { CompareOptions, JudgeType } from "@nojv/core";

import { CliError, EXIT } from "./errors";

export const LANGUAGE_FILES = {
  c: "main.c",
  cpp: "main.cpp",
  go: "main.go",
  java: "Main.java",
  javascript: "main.js",
  python: "main.py",
  rust: "main.rs",
  typescript: "main.ts",
} as const;

export type WorkspaceLanguage = keyof typeof LANGUAGE_FILES;

export const WORKSPACE_LANGUAGES = Object.keys(LANGUAGE_FILES) as WorkspaceLanguage[];

export type WorkspaceContext =
  { type: "practice" } | { type: "assignment"; assessmentId: string; courseId: string };

export interface WorkspaceSample {
  input: string;
  output: string;
}

export interface Workspace {
  version: 1;
  url: string;
  problemId: string;
  displayId: number | null;
  title: string;
  context: WorkspaceContext;
  judgeType?: JudgeType;
  language: WorkspaceLanguage;
  sourceFile: string;
  editableFiles?: string[];
  workspaceFiles?: string[];
  requiredPaths?: string[];
  compare?: CompareOptions;
  timeLimitMs: number;
  memoryLimitMb: number;
  samples: WorkspaceSample[];
}

export const WORKSPACE_DIR = ".nojv";
const WORKSPACE_FILE = "workspace.json";

export async function findWorkspace(
  start: string,
): Promise<{ root: string; workspace: Workspace }> {
  let dir = path.resolve(start);
  for (;;) {
    const file = path.join(dir, WORKSPACE_DIR, WORKSPACE_FILE);
    let raw: string | undefined;
    try {
      raw = await readFile(file, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
    if (raw !== undefined) return { root: dir, workspace: parseWorkspace(file, raw) };
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new CliError(
        "Not inside a problem workspace. Run `nojv open <problem>` first.",
        EXIT.usage,
        "no_workspace",
      );
    }
    dir = parent;
  }
}

function parseWorkspace(file: string, raw: string): Workspace {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if ((parsed as Partial<Workspace> | null)?.version !== 1) {
    throw new CliError(
      `${file} is not a valid workspace file. Run \`nojv open <problem> --force\` to recreate it.`,
      EXIT.usage,
      "workspace_invalid",
    );
  }
  return parsed as Workspace;
}

export async function writeWorkspace(root: string, workspace: Workspace): Promise<void> {
  await mkdir(path.join(root, WORKSPACE_DIR), { recursive: true });
  await writeFile(
    path.join(root, WORKSPACE_DIR, WORKSPACE_FILE),
    `${JSON.stringify(workspace, null, 2)}\n`,
  );
}

export function isLanguage(value: string): value is WorkspaceLanguage {
  return Object.hasOwn(LANGUAGE_FILES, value);
}

export function insideWorkspace(root: string, relative: string): string | null {
  const target = path.resolve(root, relative);
  return target.startsWith(root + path.sep) ? target : null;
}

export async function readWorkspaceFile(root: string, relative: string): Promise<string> {
  const target = insideWorkspace(root, relative);
  if (!target) {
    throw new CliError(
      `${relative} is outside the workspace.`,
      EXIT.usage,
      "source_outside_workspace",
    );
  }
  try {
    return await readFile(target, "utf8");
  } catch {
    throw new CliError(`Cannot read ${target}.`, EXIT.usage, "source_missing");
  }
}

export async function readSource(
  root: string,
  workspace: Workspace,
  file?: string,
): Promise<string> {
  if (!file) return readWorkspaceFile(root, workspace.sourceFile);
  try {
    return await readFile(file, "utf8");
  } catch {
    throw new CliError(`Cannot read ${file}.`, EXIT.usage, "source_missing");
  }
}

export function safeJoin(root: string, entry: string): string {
  const target = insideWorkspace(root, entry);
  if (!target) {
    throw new CliError(
      `Refusing to write outside ${root}: ${entry}`,
      EXIT.error,
      "unsafe_path",
    );
  }
  return target;
}
