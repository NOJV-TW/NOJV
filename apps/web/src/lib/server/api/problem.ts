const STATUS_CODES: Record<number, string> = {
  400: "invalid_request",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  405: "method_not_allowed",
  409: "conflict",
  410: "gone",
  413: "payload_too_large",
  422: "unprocessable",
  426: "upgrade_required",
  429: "rate_limited",
  503: "unavailable",
};

export function codeForStatus(status: number): string {
  return STATUS_CODES[status] ?? "internal_error";
}

const STATUS_TITLES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  410: "Gone",
  413: "Content Too Large",
  426: "Upgrade Required",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

export function problemResponse(
  status: number,
  detail: string,
  extra: Record<string, unknown> = {},
  headers: HeadersInit = {},
): Response {
  const code = typeof extra.code === "string" ? extra.code : codeForStatus(status);
  const body: Record<string, unknown> = {
    type: "about:blank",
    title: STATUS_TITLES[status] ?? "Error",
    status,
    detail,
    ...extra,
    code,
    message: detail,
  };
  const out = new Headers(headers);
  out.set("content-type", "application/problem+json");
  if (status === 401) out.set("www-authenticate", 'Bearer realm="nojv"');
  if (!out.has("cache-control")) out.set("cache-control", "no-store");
  if (status === 429) {
    const retryAfterSec = typeof body.retryAfterSec === "number" ? body.retryAfterSec : 60;
    out.set("retry-after", String(retryAfterSec));
  }
  return new Response(JSON.stringify(body), { status, headers: out });
}
