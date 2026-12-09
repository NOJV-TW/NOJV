import { ORPCError, implement } from "@orpc/server";
import type { RequestEvent } from "@sveltejs/kit";
import { contract } from "@nojv/core/api";
import { HttpError } from "@nojv/application";
import { ZodError } from "zod";

import { classifyRequestError } from "#lib/server/shared/handle-action-error.js";
import { apiRateLimiter, writeApiRateLimiter } from "#lib/server/shared/rate-limiter.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";

import { codeForStatus } from "./problem";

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

function rateLimitKey(event: RequestEvent): string {
  const userId = event.locals.sessionUser?.id ?? event.locals.apiTokenActor?.userId ?? null;
  return userId ? `u:${userId}` : getClientIp(event);
}

export const api = implement(contract)
  .$context<ApiContext>()
  .use(async ({ context, next, path }) => {
    const { event } = context;
    if (
      path[0] !== "deviceAuthorizations" &&
      !event.locals.sessionUser &&
      !event.locals.apiTokenActor
    ) {
      throw new ORPCError("UNAUTHORIZED", {
        status: 401,
        message: "Sign in required.",
        data: { code: "unauthenticated" },
      });
    }
    const limiter =
      event.request.method === "GET" || path[0] === "deviceAuthorizations"
        ? apiRateLimiter
        : writeApiRateLimiter;
    const verdict = await limiter.consume(rateLimitKey(event));
    if (verdict === "limited") {
      throw new ORPCError("TOO_MANY_REQUESTS", {
        status: 429,
        message: "Too many requests.",
        data: { code: "rate_limited", retryAfterSec: 60 },
      });
    }
    if (verdict === "unavailable") {
      throw new ORPCError("SERVICE_UNAVAILABLE", {
        status: 503,
        message: "Rate limiter unavailable.",
        data: { code: "unavailable" },
      });
    }
    try {
      return await next();
    } catch (error) {
      throw toOrpcError(error, event);
    }
  });
