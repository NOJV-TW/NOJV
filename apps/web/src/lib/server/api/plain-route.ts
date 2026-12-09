import type { RequestEvent } from "@sveltejs/kit";
import { HttpError } from "@nojv/application";

import { classifyRequestError } from "#lib/server/shared/handle-action-error.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";
import { apiRateLimiter, writeApiRateLimiter } from "#lib/server/shared/rate-limiter.js";

import { problemResponse } from "./problem";

export function plainApiRoute(
  handler: (event: RequestEvent) => Promise<Response>,
): (event: RequestEvent) => Promise<Response> {
  return async (event) => {
    const limiter = event.request.method === "GET" ? apiRateLimiter : writeApiRateLimiter;
    const userId = event.locals.sessionUser?.id ?? event.locals.apiTokenActor?.userId ?? null;
    const verdict = await limiter.consume(userId ? `u:${userId}` : getClientIp(event));
    if (verdict === "limited") {
      return problemResponse(429, "Too many requests.", { retryAfterSec: 60 });
    }
    if (verdict === "unavailable") return problemResponse(503, "Rate limiter unavailable.");
    try {
      return await handler(event);
    } catch (error) {
      const classified = classifyRequestError(error, event);
      const extra = error instanceof HttpError ? { ...error.data, code: error.code } : {};
      return problemResponse(classified.status, classified.message, extra);
    }
  };
}
