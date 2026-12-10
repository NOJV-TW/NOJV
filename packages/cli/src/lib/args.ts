import { text } from "node:stream/consumers";

import type { Values } from "./command";
import { UsageError } from "./errors";

export function str(values: Values, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

export function list(values: Values, name: string): string[] | undefined {
  const value = values[name];
  return Array.isArray(value) ? value : undefined;
}

export function int(
  values: Values,
  name: string,
  expected = "an integer",
  min = -Infinity,
): number | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new UsageError(`--${name} must be ${expected}.`);
  return n;
}

export function time(values: Values, name: string, kind = "time"): string | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime()))
    throw new UsageError(`--${name} is not a valid ${kind}: ${raw}`);
  return date.toISOString();
}

export function arg(positionals: string[], index: number, name: string): string {
  const value = positionals[index];
  if (!value) throw new UsageError(`Missing <${name}>.`);
  return value;
}

export function one(positionals: string[], what: string): string {
  const [value, ...rest] = positionals;
  if (!value || rest.length > 0) throw new UsageError(`Pass exactly one ${what}.`);
  return value;
}

export function oneOf<T extends string>(
  values: Values,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const match = allowed.find((value) => value === raw);
  if (!match) throw new UsageError(`--${name} must be one of ${allowed.join(", ")}.`);
  return match;
}

export function readStdin(): Promise<string> {
  return text(process.stdin);
}
