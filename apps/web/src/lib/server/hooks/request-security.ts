import { CLIENT_HEADER, parseClientHeader } from "@nojv/core/api";
import type { Handle } from "@sveltejs/kit/hooks";

import { problemResponse } from "#lib/server/api/problem.js";

type HandleEvent = Parameters<Handle>[0]["event"];

export function setSecurityHeaders(response: Response): void {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  response.headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (process.env.NODE_ENV === "production") {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

export function deriveRequestId(headers: Headers): string {
  const incoming = headers.get("x-request-id");
  if (incoming && incoming.length > 0 && incoming.length <= 128 && /^[\w.-]+$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

const FORM_CONTENT_TYPES = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
  "application/x-sveltekit-formdata",
]);

function isFormContentType(request: Request): boolean {
  const type =
    request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return !type || FORM_CONTENT_TYPES.has(type);
}

function csrfForbidden(requestId: string, cleanPath: string): Response {
  if (cleanPath.startsWith("/api/")) {
    return problemResponse(
      403,
      "CSRF validation failed.",
      { code: "csrf_failed" },
      { "x-request-id": requestId },
    );
  }
  return new Response("CSRF validation failed", {
    status: 403,
    headers: { "x-request-id": requestId },
  });
}

// SvelteKit's built-in origin CSRF (csrf.checkOrigin) is disabled globally so
// the credential-authenticated /api/registry/token endpoint can accept the
// docker registry client's cross-origin OAuth2 form POST. Re-implement the
// equivalent protection here for everything else.
export function enforceCsrf(event: HandleEvent, cleanPath: string): Response | null {
  if (["GET", "HEAD", "OPTIONS"].includes(event.request.method)) {
    return null;
  }

  // Authenticated via HTTP Basic / body credentials, never cookies, so CSRF
  // does not apply; the docker registry client posts cross-origin.
  if (cleanPath === "/api/registry/token") {
    return null;
  }

  if (cleanPath.startsWith("/api/") && event.locals.apiToken) {
    return null;
  }

  const origin = event.request.headers.get("origin");

  // Framework-parity origin CSRF for every other route: block any cross-origin
  // form-content-type submission, including one with no Origin header (which the
  // framework's checkOrigin treated as a mismatch). This is the whole guard for
  // page-route form actions and a defense-in-depth layer under the /api gate.
  if (isFormContentType(event.request) && origin !== event.url.origin) {
    return csrfForbidden(event.locals.requestId, cleanPath);
  }

  if (!cleanPath.startsWith("/api/")) {
    return null;
  }

  if (origin && origin !== event.url.origin) {
    return csrfForbidden(event.locals.requestId, cleanPath);
  }

  if (!cleanPath.startsWith("/api/auth")) {
    const xrw = event.request.headers.get("x-requested-with");
    const nojvClient = parseClientHeader(event.request.headers.get(CLIENT_HEADER));
    if (xrw !== "fetch" && !nojvClient) {
      return problemResponse(
        403,
        "CSRF token required",
        { code: "csrf_required" },
        { "x-request-id": event.locals.requestId },
      );
    }
  }

  return null;
}
