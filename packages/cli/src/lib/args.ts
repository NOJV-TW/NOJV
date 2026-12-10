import { text } from "node:stream/consumers";

import { supportedLanguages, type Language, type LatePenaltyRule } from "@nojv/core";

import type { Context, Values } from "./command";
import { UsageError } from "./errors";
import { readText } from "./files";

interface Bounds {
  min?: number;
  max?: number;
}

export function str(values: Values, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

export function list(values: Values, name: string): string[] | undefined {
  const value = values[name];
  return Array.isArray(value) ? value : undefined;
}

export function required(values: Values, name: string): string;
export function required<T>(
  values: Values,
  name: string,
  read: (values: Values, name: string) => T | undefined,
): T;
export function required(
  values: Values,
  name: string,
  read: (values: Values, name: string) => unknown = str,
): unknown {
  const value = read(values, name);
  if (value === undefined || value === "") throw new UsageError(`Missing --${name}.`);
  return value;
}

function range({ min, max }: Bounds): string {
  if (min !== undefined && max !== undefined) return ` from ${String(min)} to ${String(max)}`;
  if (min !== undefined) return ` of at least ${String(min)}`;
  if (max !== undefined) return ` of at most ${String(max)}`;
  return "";
}

function bounded(
  values: Values,
  name: string,
  bounds: Bounds,
  integer: boolean,
): number | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const n = raw.trim() === "" ? NaN : Number(raw);
  const { min = -Infinity, max = Infinity } = bounds;
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min || n > max) {
    throw new UsageError(
      `--${name} must be ${integer ? "an integer" : "a number"}${range(bounds)}, got ${raw}.`,
    );
  }
  return n;
}

export function int(values: Values, name: string, bounds: Bounds = {}): number | undefined {
  return bounded(values, name, bounds, true);
}

export function num(values: Values, name: string, bounds: Bounds = {}): number | undefined {
  return bounded(values, name, bounds, false);
}

const TIME =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:\d{2})?)?$/;

export function time(
  values: Values,
  name: string,
  { endOfDay = false }: { endOfDay?: boolean } = {},
): string | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const match = TIME.exec(raw.trim());
  if (match) {
    const [, date = "", clock, zone = ""] = match;
    const day = new Date(`${date}T00:00Z`);
    const parsed = new Date(`${date}T${clock ?? (endOfDay ? "23:59" : "00:00")}${zone}`);
    const valid =
      !Number.isNaN(day.getTime()) &&
      day.toISOString().startsWith(date) &&
      !Number.isNaN(parsed.getTime());
    if (valid) return parsed.toISOString();
  }
  throw new UsageError(
    `--${name} must be a local time like 2026-12-17 or "2026-12-17 23:59", or ISO 8601 with an offset like 2026-12-17T23:59+08:00; got ${raw}.`,
  );
}

export function arg(positionals: string[], index: number, name: string): string {
  const value = positionals[index];
  if (!value) throw new UsageError(`Missing <${name}>.`);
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

export function csv(values: Values, name: string): string[] | undefined {
  return str(values, name)
    ?.split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function languages(values: Values, name = "languages"): Language[] | undefined {
  return csv(values, name)?.map((item) => {
    const match = supportedLanguages.find((language) => language === item);
    if (!match) {
      throw new UsageError(
        `--${name}: unknown language ${item}. Use ${supportedLanguages.join(", ")}.`,
      );
    }
    return match;
  });
}

export function problemSpecs(
  values: Values,
  minPoints = 0,
): { ref: string; points?: number }[] | undefined {
  return list(values, "problem")?.map((spec) => {
    const at = spec.lastIndexOf(":");
    const ref = at < 0 ? spec : spec.slice(0, at);
    const points = at < 0 ? undefined : spec.slice(at + 1);
    if (
      !ref ||
      (points !== undefined && (!/^\d+$/.test(points) || Number(points) < minPoints))
    ) {
      throw new UsageError(
        `--problem takes <problem>[:<points>] with whole-number points${minPoints > 0 ? ` of at least ${String(minPoints)}` : ""}, got ${spec}.`,
      );
    }
    return points === undefined ? { ref } : { ref, points: Number(points) };
  });
}

export function latePenalty(values: Values): LatePenaltyRule | null | undefined {
  const raw = str(values, "late-penalty");
  if (raw === undefined) return undefined;
  if (raw === "none") return null;
  const match = /^(flat|daily):(\d+(?:\.\d+)?)$/.exec(raw);
  const pct = Number(match?.[2]);
  if (!match || pct > 100) {
    throw new UsageError(
      `--late-penalty takes none, flat:<percent> or daily:<percent> (0-100), got ${raw}.`,
    );
  }
  return match[1] === "flat"
    ? { type: "flat_late_penalty", penaltyPct: pct }
    : { type: "daily_late_penalty", perDayPct: pct };
}

export function attemptReset(values: Values): number | undefined {
  const raw = str(values, "attempt-reset");
  if (raw === undefined) return undefined;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (!match) throw new UsageError(`--attempt-reset takes a local time HH:MM, got ${raw}.`);
  return Number(match[1]) * 60 + Number(match[2]);
}

export function nothingToChange<T extends object>(patch: T): T {
  if (Object.values(patch).every((value) => value === undefined)) {
    throw new UsageError("Nothing to change.");
  }
  return patch;
}

export function readStdin(): Promise<string> {
  return text(process.stdin);
}

export async function textFrom(
  ctx: Context,
  values: Values,
  names: { text: string; file: string },
): Promise<string | undefined> {
  const inline = str(values, names.text);
  const file = str(values, names.file);
  if (inline !== undefined && file !== undefined) {
    throw new UsageError(`Pass either --${names.text} or --${names.file}, not both.`);
  }
  if (file === undefined) return inline;
  if (file === "-") return readStdin();
  return readText(ctx, file);
}
