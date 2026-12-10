import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Context } from "./command";
import { CliError, EXIT, UsageError } from "./errors";

export function readText(ctx: Context, file: string): Promise<string>;
export function readText(ctx: Context, file: string, options: { bytes: true }): Promise<Buffer>;
export async function readText(
  ctx: Context,
  file: string,
  options: { bytes?: boolean } = {},
): Promise<string | Buffer> {
  const target = path.resolve(ctx.cwd, file);
  try {
    return options.bytes ? await readFile(target) : await readFile(target, "utf8");
  } catch {
    throw new CliError(`Cannot read ${target}.`, EXIT.usage, "file_missing");
  }
}

export async function readJson(ctx: Context, file: string): Promise<unknown> {
  const raw = await readText(ctx, file);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new UsageError(`${file} is not valid JSON.`);
  }
}

export async function writeOut(
  ctx: Context,
  file: string,
  data: string | Uint8Array,
): Promise<string> {
  const target = path.resolve(ctx.cwd, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
  return target;
}

export async function listFiles(root: string, dir = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, dir), { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(root, rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}
