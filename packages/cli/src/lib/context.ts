import { str } from "./args";
import type { Option, Values } from "./command";
import { UsageError } from "./errors";

type ContextType = "assignment" | "contest" | "exam";

export function contextOptions<T extends ContextType>(types: readonly T[]): Record<T, Option> {
  return Object.fromEntries(
    types.map((type) => [type, { type: "string", description: `The ${type} id` }]),
  ) as Record<T, Option>;
}

export function contextUsage(types: readonly ContextType[]): string {
  return types.map((type) => `--${type} <${type}Id>`).join(" | ");
}

export function optionalContextOf<T extends ContextType>(
  values: Values,
  types: readonly T[],
): { type: T; id: string } | undefined {
  const given = types.flatMap((type) => {
    const id = str(values, type);
    return id ? [{ type, id }] : [];
  });
  if (given.length > 1) {
    throw new UsageError(`Give only one of ${contextUsage(types)}.`);
  }
  return given[0];
}

export function contextOf<T extends ContextType>(
  values: Values,
  types: readonly T[],
): { type: T; id: string } {
  const context = optionalContextOf(values, types);
  if (!context) throw new UsageError(`Give exactly one of ${contextUsage(types)}.`);
  return context;
}
