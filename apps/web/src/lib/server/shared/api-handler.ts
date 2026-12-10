import { error, isRedirect } from "@sveltejs/kit";
import type { RequestEvent } from "@sveltejs/kit";
import { ZodError } from "zod";
import { HttpError } from "@nojv/application";

import { problemResponse } from "../api/problem";
import { classifyRequestError } from "./handle-action-error";
import { apiRateLimiter, registryTokenRateLimiter, type RateLimiterLike } from "./rate-limiter";
import { getClientIp } from "./client-ip";

type ApiHandler = (event: RequestEvent) => Promise<Response>;

export const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

export async function readBodyWithinLimit(
  request: Request,
  maxBytes: number,
): Promise<Buffer<ArrayBuffer>> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) error(413, "Request body too large");
  const stream = request.body;
  if (stream === null) return Buffer.alloc(0);

  const reader = stream.getReader();
  let received = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        error(413, "Request body too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, received);
}

export async function readFormData(event: RequestEvent, maxBytes: number): Promise<FormData> {
  const body = await readBodyWithinLimit(event.request, maxBytes);
  return new Response(body, { headers: event.request.headers }).formData().catch(() => {
    error(400, "Invalid request body: expected form data.");
  });
}

export function errorResponse(error: unknown, event: RequestEvent): Response {
  const classified = classifyRequestError(error, event);
  return problemResponse(classified.status, classified.message, {
    ...(error instanceof HttpError ? { ...error.data, code: error.code } : {}),
    ...(error instanceof ZodError ? { issues: error.issues } : {}),
  });
}

export function rateLimitKey(event: RequestEvent): string {
  const userId = event.locals.sessionUser?.id ?? event.locals.apiTokenActor?.userId ?? null;
  return userId ? `u:${userId}` : getClientIp(event);
}

function wrapHandler(handler: ApiHandler, rateLimiter: RateLimiterLike): ApiHandler {
  return async (event) => {
    const rateLimit = await rateLimiter.consume(rateLimitKey(event));
    if (rateLimit === "limited") {
      return problemResponse(429, "Too many requests.", { retryAfterSec: 60 });
    }
    if (rateLimit === "unavailable") {
      return problemResponse(503, "Rate limiter unavailable.");
    }

    try {
      return await handler(event);
    } catch (error) {
      if (isRedirect(error)) {
        throw error;
      }
      return errorResponse(error, event);
    }
  };
}

export function apiHandler(handler: ApiHandler): ApiHandler {
  return wrapHandler(handler, apiRateLimiter);
}

export function registryTokenApiHandler(handler: ApiHandler): ApiHandler {
  return wrapHandler(handler, registryTokenRateLimiter);
}
