import { OpenAPIHandler } from "@orpc/openapi/fetch";
import type { ORPCError } from "@orpc/server";
import type { RequestEvent } from "@sveltejs/kit";
import { API_PREFIX, findApiOperation } from "@nojv/core/api";
import { MAX_SUBMISSION_BODY_BYTES } from "@nojv/core";

import { JSON_BODY_LIMIT_BYTES } from "#lib/server/shared/api-handler.js";

import { problemResponse } from "./problem";
import { router } from "./router";

const BODY_LIMITS: Record<string, number> = {
  "submissions.create": MAX_SUBMISSION_BODY_BYTES,
};

const handler = new OpenAPIHandler(router, {
  customErrorResponseBodyEncoder: (error: ORPCError<string, unknown>) => {
    const data = (error.data ?? {}) as Record<string, unknown>;
    return { ...data, __status: error.status, __message: error.message };
  },
});

function limitBody(
  request: Request,
  maxBytes: number,
): Response | { request: Request; overflowed: () => boolean } {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return problemResponse(413, "Request body too large.");
  }
  let received = 0;
  if (!request.body) return { request, overflowed: () => false };
  const counted = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBytes) controller.error(new Error("Request body too large."));
        else controller.enqueue(chunk);
      },
    }),
  );
  return {
    request: new Request(request, { body: counted, duplex: "half" } as RequestInit),
    overflowed: () => received > maxBytes,
  };
}

export async function handleApiRequest(event: RequestEvent): Promise<Response> {
  const operation = findApiOperation(event.request.method, event.url.pathname);
  if (!operation) return problemResponse(404, "No such API operation.");
  const limited = limitBody(event.request, BODY_LIMITS[operation.key] ?? JSON_BODY_LIMIT_BYTES);
  if (limited instanceof Response) return limited;

  const { matched, response } = await handler.handle(limited.request, {
    prefix: API_PREFIX,
    context: { event },
  });
  if (!matched) return problemResponse(404, "No such API operation.");
  if (limited.overflowed()) return problemResponse(413, "Request body too large.");
  if (response.status < 400) return response;

  const raw = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const { __status, __message, ...data } = raw;
  const status = typeof __status === "number" ? __status : response.status;
  const message = typeof __message === "string" ? __message : "Request failed.";
  if (status === 400 && !data.code) data.code = "invalid_request";
  return problemResponse(status, message, data);
}
