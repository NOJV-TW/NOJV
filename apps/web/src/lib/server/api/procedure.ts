import { ORPCError, implement } from "@orpc/server";
import type { RequestEvent } from "@sveltejs/kit";
import { contract, type ApiMeta } from "@nojv/core/api";
import { HttpError } from "@nojv/application";
import { ZodError } from "zod";

import { classifyRequestError } from "#lib/server/shared/handle-action-error.js";
import {
  apiRateLimiter,
  draftApiRateLimiter,
  writeApiRateLimiter,
} from "#lib/server/shared/rate-limiter.js";
import { rateLimitKey } from "#lib/server/shared/api-handler.js";

import { codeForStatus, problemResponse } from "./problem";

export interface ApiContext {
  event: RequestEvent;
}

function toOrpcError(error: unknown, event: RequestEvent): ORPCError<string, unknown> {
  if (error instanceof ORPCError) return error as ORPCError<string, unknown>;
  const classified = classifyRequestError(error, event);
  const domain = error instanceof HttpError ? error : undefined;
  return new ORPCError(codeForStatus(classified.status).toUpperCase(), {
    status: classified.status,
    message: classified.message,
    data: {
      code: domain?.code ?? codeForStatus(classified.status),
      ...(domain?.data ?? {}),
      ...(error instanceof ZodError ? { issues: error.issues } : {}),
    },
  });
}

export async function gate(event: RequestEvent, meta: ApiMeta): Promise<Response | null> {
  if (!meta.anonymous && !event.locals.sessionUser && !event.locals.apiTokenActor) {
    return problemResponse(401, "Sign in required.");
  }
  const limiter =
    meta.rateLimit === "draft"
      ? draftApiRateLimiter
      : event.request.method === "GET" || meta.anonymous
        ? apiRateLimiter
        : writeApiRateLimiter;
  const verdict = await limiter.consume(rateLimitKey(event));
  if (verdict === "limited") {
    return problemResponse(429, "Too many requests.", { retryAfterSec: 60 });
  }
  if (verdict === "unavailable") return problemResponse(503, "Rate limiter unavailable.");
  return null;
}

export const api = implement(contract)
  .$context<ApiContext>()
  .use(async ({ context, next }) => {
    try {
      return await next();
    } catch (error) {
      throw toOrpcError(error, context.event);
    }
  });
