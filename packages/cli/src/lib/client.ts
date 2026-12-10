import { createORPCClient } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { API_PREFIX, CLIENT_HEADER, contract } from "@nojv/core/api";

import { version } from "../../package.json";
import { CliError, EXIT, NojvApiError } from "./errors";

export const DEFAULT_URL = "https://nojv.tw";
export const CLIENT_ID = `cli/${version}`;

interface ClientOptions {
  url: string;
  token?: string | undefined;
  fetch?: typeof globalThis.fetch | undefined;
}

export type NojvClient = JsonifiedClient<ContractRouterClient<typeof contract>>;

async function toApiError(response: Response): Promise<NojvApiError> {
  const text = await response.text();
  let problem: NojvApiError["problem"];
  try {
    problem = JSON.parse(text) as NojvApiError["problem"];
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
      let response: Response;
      try {
        response = await doFetch(request, init);
      } catch (error) {
        const cause = (error as { cause?: { code?: string; message?: string } }).cause;
        throw new CliError(
          `Cannot reach ${options.url}: ${cause?.code ?? cause?.message ?? (error as Error).message}`,
          EXIT.error,
          "network_error",
        );
      }
      if (!response.ok) throw await toApiError(response);
      return response;
    },
  });
  return createORPCClient(link);
}
