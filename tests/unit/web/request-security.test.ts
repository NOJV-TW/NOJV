import { describe, expect, it } from "vitest";

import { enforceCsrf, setSecurityHeaders } from "#lib/server/hooks/request-security.js";

const ORIGIN = "https://nojv.tw";

function makeEvent(options: {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  apiToken?: unknown;
}) {
  const url = new URL(`${ORIGIN}${options.path ?? "/"}`);
  const method = options.method ?? "POST";
  const isBodyless = ["GET", "HEAD"].includes(method);
  // A string body would auto-set content-type: text/plain (a form content type);
  // default to a JSON body so an unspecified content-type models a normal API
  // fetch, and tests that exercise form submissions set the header explicitly.
  const headers = new Headers(options.headers ?? {});
  if (!isBodyless && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  return {
    url,
    request: new Request(url, {
      method,
      headers,
      ...(isBodyless ? {} : { body: "{}" }),
    }),
    locals: { requestId: "req-test", apiToken: options.apiToken ?? null },
  } as unknown as Parameters<typeof enforceCsrf>[0];
}

function run(options: Parameters<typeof makeEvent>[0]): Response | null {
  return enforceCsrf(makeEvent(options), options.path ?? "/");
}

describe("enforceCsrf — page routes (parity with SvelteKit checkOrigin)", () => {
  it("blocks a cross-origin page POST without a content type", () => {
    const event = makeEvent({
      method: "POST",
      path: "/settings",
      headers: { origin: "https://attacker.example", "content-type": "" },
    });
    expect(enforceCsrf(event, "/settings")?.status).toBe(403);
  });

  it("blocks a cross-site form POST without an Origin header", () => {
    const res = run({
      path: "/problems/1",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(res?.status).toBe(403);
  });

  it("blocks a cross-site multipart POST from a foreign origin", () => {
    const res = run({
      path: "/settings",
      headers: {
        "content-type": "multipart/form-data; boundary=x",
        origin: "https://evil.example.com",
      },
    });
    expect(res?.status).toBe(403);
  });

  it("blocks cross-site form PUT/PATCH/DELETE too", () => {
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const res = run({
        method,
        path: "/settings",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      expect(res?.status, method).toBe(403);
    }
  });

  it("allows a same-origin form POST", () => {
    const res = run({
      path: "/settings",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: ORIGIN,
      },
    });
    expect(res).toBeNull();
  });

  it("allows non-form content types (matches the framework's scope)", () => {
    const res = run({
      path: "/some-page",
      headers: { "content-type": "application/json" },
    });
    expect(res).toBeNull();
  });

  it("ignores GET requests", () => {
    expect(run({ method: "GET", path: "/problems" })).toBeNull();
  });
});

describe("setSecurityHeaders", () => {
  it("enables cross-origin isolation for browser-local execution", () => {
    const response = new Response();
    setSecurityHeaders(response);

    expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
    expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
  });
});

describe("enforceCsrf — /api routes", () => {
  it("allows a body-less credential DELETE, which carries no content type or Origin", () => {
    const event = {
      url: new URL(`${ORIGIN}/api/exams/e1`),
      request: new Request(`${ORIGIN}/api/exams/e1`, { method: "DELETE" }),
      locals: { requestId: "req-test", apiToken: { tokenId: "t1" } },
    } as unknown as Parameters<typeof enforceCsrf>[0];
    expect(enforceCsrf(event, "/api/exams/e1")).toBeNull();
    const cookieOnly = { ...event, locals: { requestId: "req-test", apiToken: null } };
    expect(enforceCsrf(cookieOnly, "/api/exams/e1")?.status).toBe(403);
  });

  it("blocks a POST without x-requested-with", async () => {
    const res = run({
      path: "/api/submissions",
      headers: { "content-type": "application/json" },
    });
    expect(res?.status).toBe(403);
    expect(await res?.json()).toMatchObject({ code: "csrf_required" });
  });

  it("answers a cross-origin /api POST with a problem+json csrf_failed", async () => {
    const res = run({
      path: "/api/submissions",
      headers: { "content-type": "application/json", origin: "https://attacker.example" },
    });
    expect(res?.status).toBe(403);
    expect(res?.headers.get("content-type")).toBe("application/problem+json");
    expect(await res?.json()).toMatchObject({ code: "csrf_failed" });
  });

  it("keeps the plain-text body for a cross-origin page form POST", async () => {
    const res = run({
      path: "/settings",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(res?.headers.get("content-type")).not.toBe("application/problem+json");
    expect(await res?.text()).toBe("CSRF validation failed");
  });

  it("allows a POST with x-requested-with: fetch", () => {
    const res = run({
      path: "/api/submissions",
      headers: { "content-type": "application/json", "x-requested-with": "fetch" },
    });
    expect(res).toBeNull();
  });

  it("allows a CLI-identified POST without x-requested-with", () => {
    const res = run({
      path: "/api/device-authorizations",
      headers: { "content-type": "application/json", "x-nojv-client": "cli/0.1.0" },
    });
    expect(res).toBeNull();
  });

  it("allows a bearer-authenticated DELETE with no body or content type", () => {
    const res = run({
      method: "DELETE",
      path: "/api/notifications/n1",
      headers: { "content-type": "text/plain" },
      apiToken: { userId: "u1" },
    });
    expect(res).toBeNull();
  });

  it("blocks a cross-origin POST even with x-requested-with", () => {
    const res = run({
      path: "/api/submissions",
      headers: { "x-requested-with": "fetch", origin: "https://evil.example.com" },
    });
    expect(res?.status).toBe(403);
  });

  it("exempts /api/auth from the x-requested-with gate but not from origin checks", () => {
    expect(run({ path: "/api/auth/sign-in" })).toBeNull();
    const crossOrigin = run({
      path: "/api/auth/sign-in",
      headers: { origin: "https://evil.example.com" },
    });
    expect(crossOrigin?.status).toBe(403);
  });

  it("blocks a no-Origin form POST to /api/auth (framework-parity, not exempted)", () => {
    const res = run({
      path: "/api/auth/sign-in",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(res?.status).toBe(403);
  });

  it("lets a credential request without Origin or a JSON body through", () => {
    const bodiless = {
      method: "DELETE",
      path: "/api/overrides/o1",
      headers: { "content-type": "text/plain" },
    };
    expect(run({ ...bodiless, apiToken: { tokenId: "t" } })).toBeNull();
    expect(run(bodiless)?.status).toBe(403);
  });

  it("allows a same-origin form POST to /api/auth", () => {
    const res = run({
      path: "/api/auth/sign-in",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
    });
    expect(res).toBeNull();
  });

  it("lets a verified CLI credential send a bodyless DELETE without Origin", () => {
    const event = {
      url: new URL(`${ORIGIN}/api/posts/p1`),
      request: new Request(`${ORIGIN}/api/posts/p1`, { method: "DELETE" }),
      locals: { requestId: "req-test", apiToken: { tokenId: "t1" } },
    } as unknown as Parameters<typeof enforceCsrf>[0];
    expect(enforceCsrf(event, "/api/posts/p1")).toBeNull();
    const cookieOnly = {
      ...event,
      locals: { requestId: "req-test", apiToken: null },
    } as unknown as Parameters<typeof enforceCsrf>[0];
    expect(enforceCsrf(cookieOnly, "/api/posts/p1")?.status).toBe(403);
  });
});

describe("enforceCsrf — CLI credentials", () => {
  it("allows a bodyless credential DELETE without Origin or content type", () => {
    const event = makeEvent({
      method: "DELETE",
      path: "/api/contests/c1/registration",
      apiToken: { tokenId: "t1" },
    });
    event.request.headers.delete("content-type");
    expect(enforceCsrf(event, "/api/contests/c1/registration")).toBeNull();
  });
});

describe("enforceCsrf — /api/registry/token exemption", () => {
  it("allows the docker/containerd OAuth2 form POST (no Origin, form content type)", () => {
    const res = run({
      path: "/api/registry/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(res).toBeNull();
  });

  it("allows it even from a foreign origin — the endpoint is credential-authenticated", () => {
    const res = run({
      path: "/api/registry/token",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://evil.example.com",
      },
    });
    expect(res).toBeNull();
  });
});

describe("enforceCsrf — CLI credential requests", () => {
  it("allows a credential multipart POST and a bodiless DELETE without an Origin", () => {
    const apiToken = { tokenId: "tok", client: "cli/0.1.0" };
    expect(
      run({
        path: "/api/problems/p1/images",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        apiToken,
      }),
    ).toBeNull();
    expect(
      run({
        method: "DELETE",
        path: "/api/problems/p1",
        headers: { "content-type": "" },
        apiToken,
      }),
    ).toBeNull();
  });

  it("still blocks the same multipart POST when it carries no credential", () => {
    const res = run({
      path: "/api/problems/p1/images",
      headers: { "content-type": "multipart/form-data; boundary=x" },
    });
    expect(res?.status).toBe(403);
  });
});
