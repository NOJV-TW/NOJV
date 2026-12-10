import { createORPCClient } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { API_PREFIX, CLIENT_HEADER, contract } from "@nojv/core/api";

import { version } from "../../package.json";

export const DEFAULT_URL = "https://nojv.tw";
export const CLIENT_ID = `cli/${version}`;

export interface ProblemDetails {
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

export interface ClientOptions {
  url: string;
  token?: string | undefined;
  fetch?: typeof globalThis.fetch | undefined;
}

export type NojvClient = JsonifiedClient<ContractRouterClient<typeof contract>>;

async function toApiError(response: Response): Promise<NojvApiError> {
  const text = await response.text();
  let problem: ProblemDetails;
  try {
    problem = JSON.parse(text) as ProblemDetails;
  } catch {
    problem = { status: response.status, code: "http_error", detail: text.slice(0, 500) };
  }
  problem.status ||= response.status;
  problem.code ||= "http_error";
  const retryAfter = Number(response.headers.get("retry-after"));
  return new NojvApiError(
    problem,
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  );
}

export function createClient(options: ClientOptions): NojvClient {
  const doFetch = options.fetch ?? globalThis.fetch;
  const link = new OpenAPILink(contract, {
    url: `${options.url}${API_PREFIX}`,
    headers: () => ({
      [CLIENT_HEADER]: CLIENT_ID,
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    }),
    fetch: async (request, init) => {
      const response = await doFetch(request, init);
      if (!response.ok) throw await toApiError(response);
      return response;
    },
  });
  return createORPCClient(link);
}
