export const EXIT = { ok: 0, error: 1, usage: 2, auth: 3, limited: 4 } as const;

interface ProblemDetails {
  type?: string;
  title?: string;
  status: number;
  detail?: string;
  code: string;
  message?: string;
  [key: string]: unknown;
}

export class NojvApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problem: ProblemDetails;
  readonly retryAfterSec: number | null;

  constructor(problem: ProblemDetails, retryAfterSec: number | null) {
    super(
      problem.detail ?? problem.message ?? problem.title ?? `HTTP ${String(problem.status)}`,
    );
    this.name = "NojvApiError";
    this.status = problem.status;
    this.code = problem.code;
    this.problem = problem;
    this.retryAfterSec = retryAfterSec;
  }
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

export class UsageError extends CliError {
  constructor(message: string) {
    super(message, EXIT.usage, "invalid_usage");
  }
}

export function exitCodeFor(error: unknown): number {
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
  if (error instanceof CliError) return { error: { code: error.code, message: error.message } };
  return {
    error: {
      code: "internal_error",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}
