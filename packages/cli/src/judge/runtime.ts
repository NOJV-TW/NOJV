import { spawn } from "node:child_process";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { Language } from "@nojv/core";

import { cacheDir } from "../lib/config";
import { CliError, EXIT } from "../lib/errors";
import type { LocalEngine } from "./engine";

export const WASM_OJ_SERVER_VERSION = "0.2.6";
export const WASM_OJ_TOOLCHAIN_VERSION = "0.2.0";
export const MIN_NODE_VERSION = "24.18.0";

const TOOLCHAINS = {
  c: "clang",
  cpp: "clang",
  go: "go",
  java: "java",
  javascript: "javascript",
  typescript: "javascript",
  python: "python",
  rust: "rust",
} as const satisfies Record<Language, string>;

type Toolchain = (typeof TOOLCHAINS)[Language];

const NATIVE_BINARIES = ["wasm-oj-compiler", "wasm-oj-runner"] as const;

export function judgeDir(): string {
  return path.join(cacheDir(), "judge", `wasm-oj-${WASM_OJ_SERVER_VERSION}`);
}

export function toolchainsFor(languages: readonly Language[]): Toolchain[] {
  return [...new Set(languages.map((language) => TOOLCHAINS[language]))].sort();
}

function versionAtLeast(actual: string, minimum: string): boolean {
  const a = actual.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < b.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

export function assertNodeVersion(actual = process.versions.node): void {
  if (!versionAtLeast(actual, MIN_NODE_VERSION)) {
    throw new CliError(
      `Local judging needs Node.js ${MIN_NODE_VERSION} or later (the WASM-OJ runtime requires it); this is Node.js ${actual}. Upgrade Node.js, or submit with \`nojv submit\` to judge on the server.`,
      EXIT.error,
      "node_too_old",
    );
  }
}

function exe(name: string): string {
  return process.platform === "win32" ? `${name}.exe` : name;
}

function npmCommand(): [string, string[]] {
  if (process.platform === "win32") {
    return [
      process.execPath,
      [path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")],
    ];
  }
  return ["npm", []];
}

function execute(command: string, args: string[], cwd: string, missing: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", 2, 2], shell: false });
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "ENOENT"
          ? new CliError(missing, EXIT.error, "judge_setup_failed")
          : error,
      );
    });
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else
        reject(
          new CliError(
            `\`${path.basename(command)} ${args.join(" ")}\` failed (${signal ?? `exit ${String(code)}`}).`,
            EXIT.error,
            "judge_setup_failed",
          ),
        );
    });
  });
}

async function installedVersion(dir: string, name: string): Promise<string | null> {
  try {
    const manifest = JSON.parse(
      await readFile(path.join(dir, "node_modules", name, "package.json"), "utf8"),
    ) as { version?: string };
    return manifest.version ?? null;
  } catch {
    return null;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

function packageSpecs(toolchains: readonly Toolchain[]): Record<string, string> {
  return {
    "@wasm-oj/server": WASM_OJ_SERVER_VERSION,
    ...Object.fromEntries(
      toolchains.map((id) => [`@wasm-oj/toolchain-${id}`, WASM_OJ_TOOLCHAIN_VERSION]),
    ),
  };
}

async function ensurePackages(
  dir: string,
  toolchains: readonly Toolchain[],
  info: (text: string) => void,
): Promise<void> {
  const wanted = packageSpecs(toolchains);
  const missing: string[] = [];
  for (const [name, version] of Object.entries(wanted)) {
    if ((await installedVersion(dir, name)) !== version) missing.push(`${name}@${version}`);
  }
  if (missing.length === 0) return;
  await mkdir(dir, { recursive: true });
  if (!(await exists(path.join(dir, "package.json")))) {
    await writeFile(path.join(dir, "package.json"), '{ "private": true }\n');
  }
  info(`Installing ${missing.join(", ")} into ${dir} (first use)...`);
  const [command, prefix] = npmCommand();
  await execute(
    command,
    [
      ...prefix,
      "install",
      "--prefix",
      dir,
      "--save-exact",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--omit=dev",
      ...missing,
    ],
    dir,
    "npm was not found. Local judging installs the WASM-OJ runtime with npm, which ships with Node.js.",
  );
}

async function ensureNativeRuntime(dir: string, info: (text: string) => void): Promise<string> {
  const override = process.env.NOJV_WASM_OJ_RUNTIME_DIR;
  if (override) return override;
  const runtimeDir = path.join(dir, "runtime");
  const present = await Promise.all(
    NATIVE_BINARIES.map((name) => exists(path.join(runtimeDir, exe(name)))),
  );
  if (present.every(Boolean)) return runtimeDir;
  const serverDir = path.join(dir, "node_modules", "@wasm-oj", "server");
  const targetDir = path.join(dir, "cargo-target");
  info(
    "Building the WASM-OJ native runtime with cargo (first use only, a few minutes; @wasm-oj/server publishes no prebuilt binaries)...",
  );
  await execute(
    "cargo",
    [
      "build",
      "--locked",
      "--release",
      "--bins",
      "--manifest-path",
      path.join(serverDir, "crates", "runtime-core", "Cargo.toml"),
      "--target-dir",
      targetDir,
    ],
    serverDir,
    "Local judging needs the WASM-OJ native runtime, which is built from source with Rust. Install Rust from https://rustup.rs and run the command again, or set NOJV_WASM_OJ_RUNTIME_DIR to a directory containing wasm-oj-compiler and wasm-oj-runner.",
  );
  await mkdir(runtimeDir, { recursive: true });
  for (const name of NATIVE_BINARIES) {
    await copyFile(
      path.join(targetDir, "release", exe(name)),
      path.join(runtimeDir, exe(name)),
    );
  }
  await rm(targetDir, { recursive: true, force: true });
  return runtimeDir;
}

async function importPackage<T>(dir: string, name: string): Promise<T> {
  const root = path.join(dir, "node_modules", name);
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as {
    exports: { ".": { import: string } };
  };
  return (await import(pathToFileURL(path.join(root, manifest.exports["."].import)).href)) as T;
}

interface ServerModule {
  createServerEngine(options: {
    runtimeDirectory: string;
    toolchains: readonly unknown[];
    cacheDirectory: string;
  }): Promise<LocalEngine>;
}

export interface LoadedEngine {
  engine: LocalEngine;
  pchHeader: string;
}

export async function loadEngine(
  languages: readonly Language[],
  info: (text: string) => void,
): Promise<LoadedEngine> {
  assertNodeVersion();
  const dir = judgeDir();
  const toolchains = toolchainsFor(languages);
  await ensurePackages(dir, toolchains, info);
  const runtimeDirectory = await ensureNativeRuntime(dir, info);
  const server = await importPackage<ServerModule>(dir, "@wasm-oj/server");
  const core = await importPackage<{ WASM_OJ_LIBCXX_PCH_HEADER: string }>(dir, "@wasm-oj/core");
  const sources = await Promise.all(
    toolchains.map(async (id) =>
      (
        await importPackage<{ serverSource(): unknown }>(dir, `@wasm-oj/toolchain-${id}`)
      ).serverSource(),
    ),
  );
  try {
    const engine = await server.createServerEngine({
      runtimeDirectory,
      toolchains: sources,
      cacheDirectory: path.join(dir, "engine"),
    });
    return { engine, pchHeader: core.WASM_OJ_LIBCXX_PCH_HEADER };
  } catch (error) {
    throw new CliError(
      `The local WASM-OJ runtime failed to start: ${error instanceof Error ? error.message : String(error)}`,
      EXIT.error,
      "judge_setup_failed",
    );
  }
}
