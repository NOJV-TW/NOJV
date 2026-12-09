import { createORPCClient } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { API_PREFIX, CLIENT_HEADER, contract } from "@nojv/core/api";

import { version as packageVersion } from "../../package.json";

export const DEFAULT_URL = "https://nojv.tw";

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
  token?: string | undefined;
  url?: string | undefined;
  client?: string | undefined;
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

export function createClient(options: ClientOptions = {}): NojvClient {
  let baseUrl = options.url ?? DEFAULT_URL;
  while (baseUrl.endsWith("/")) baseUrl = baseUrl.slice(0, -1);
  const doFetch = options.fetch ?? globalThis.fetch;
  const link = new OpenAPILink(contract, {
    url: `${baseUrl}${API_PREFIX}`,
    headers: () => ({
      [CLIENT_HEADER]: options.client ?? `sdk/${packageVersion}`,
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
