import { NojvApiError } from "../sdk/client";

export const EXIT = { ok: 0, error: 1, usage: 2, auth: 3, limited: 4 } as const;

export class UsageError extends Error {
  readonly exitCode = EXIT.usage;
}

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT.error,
    readonly code = "cli_error",
  ) {
    super(message);
  }
}

export function exitCodeFor(error: unknown): number {
  if (error instanceof UsageError) return EXIT.usage;
  if (error instanceof CliError) return error.exitCode;
  if (error instanceof NojvApiError) {
    if (error.status === 401 || error.status === 403) return EXIT.auth;
    if (error.status === 429) return EXIT.limited;
    if (error.status === 400 || error.status === 422) return EXIT.usage;
  }
  return EXIT.error;
}

export function errorBody(error: unknown): Record<string, unknown> {
  if (error instanceof NojvApiError) {
    return { error: { ...error.problem, retryAfterSec: error.retryAfterSec ?? undefined } };
  }
  if (error instanceof UsageError)
    return { error: { code: "invalid_usage", message: error.message } };
  if (error instanceof CliError) return { error: { code: error.code, message: error.message } };
  return {
    error: {
      code: "internal_error",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}
