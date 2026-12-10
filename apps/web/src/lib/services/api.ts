import { createORPCClient } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { API_PREFIX, contract } from "@nojv/core/api";

export interface ProblemDetails {
  status: number;
  code: string;
  title?: string;
  detail?: string;
  message?: string;
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(readonly problem: ProblemDetails) {
    super(
      problem.detail ?? problem.message ?? problem.title ?? `HTTP ${String(problem.status)}`,
    );
    this.name = "ApiError";
    this.status = problem.status;
    this.code = problem.code;
  }
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError && error.problem.detail ? error.problem.detail : fallback;
}

interface ApiContext {
  keepalive?: boolean;
}

const link = new OpenAPILink<ApiContext>(contract, {
  url: () => `${location.origin}${API_PREFIX}`,
  headers: { "x-requested-with": "fetch" },
  fetch: async (request, init, { context }) => {
    const response = await fetch(request, {
      ...init,
      cache: "no-store",
      keepalive: context.keepalive === true,
    });
    if (response.ok) return response;
    const body: unknown = await response.json().catch(() => null);
    throw new ApiError({
      code: "http_error",
      ...(typeof body === "object" ? body : null),
      status: response.status,
    });
  },
});

export const api: JsonifiedClient<ContractRouterClient<typeof contract, ApiContext>> =
  createORPCClient(link);
