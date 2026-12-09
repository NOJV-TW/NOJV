import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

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

export type WorkspaceContext =
  | { type: "practice" }
  | { type: "assignment"; assessmentId: string; courseId: string }
  | { type: "contest"; contestId: string };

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
  language: WorkspaceLanguage;
  sourceFile: string;
  editableFiles?: string[];
  timeLimitMs: number;
  memoryLimitMb: number;
  samples: WorkspaceSample[];
}

export const WORKSPACE_DIR = ".nojv";
export const WORKSPACE_FILE = "workspace.json";

export async function findWorkspace(
  start: string,
): Promise<{ root: string; workspace: Workspace }> {
  let dir = path.resolve(start);
  for (;;) {
    try {
      const raw = await readFile(path.join(dir, WORKSPACE_DIR, WORKSPACE_FILE), "utf8");
      return { root: dir, workspace: JSON.parse(raw) as Workspace };
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) {
        throw new CliError(
          "Not inside a problem workspace. Run `nojv open <problem>` first, or pass the problem explicitly.",
          EXIT.usage,
          "no_workspace",
        );
      }
      dir = parent;
    }
  }
}

export async function writeWorkspace(root: string, workspace: Workspace): Promise<void> {
  await mkdir(path.join(root, WORKSPACE_DIR), { recursive: true });
  await writeFile(
    path.join(root, WORKSPACE_DIR, WORKSPACE_FILE),
    `${JSON.stringify(workspace, null, 2)}\n`,
  );
}

export async function readSource(
  root: string,
  workspace: Workspace,
  file?: string,
): Promise<string> {
  const target = path.resolve(root, file ?? workspace.sourceFile);
  try {
    return await readFile(target, "utf8");
  } catch {
    throw new CliError(`Cannot read ${target}.`, EXIT.usage, "source_missing");
  }
}
