import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { exitAdminMode, loggerError } = vi.hoisted(() => ({
  exitAdminMode: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("@nojv/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nojv/application")>();
  return { ...actual, exitAdminMode };
});
vi.mock("#lib/server/auth.js", () => ({ requireApiAuth: vi.fn() }));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: async () => "allowed" },
  writeApiRateLimiter: { consume: async () => "allowed" },
  draftApiRateLimiter: { consume: async () => "allowed" },
  registryTokenRateLimiter: { consume: async () => "allowed" },
}));
vi.mock("#lib/server/logger.js", () => ({ createLogger: () => ({ error: loggerError }) }));

import { handleApiRequest } from "#lib/server/api/handler.js";
import { JSON_BODY_LIMIT_BYTES, readFormData } from "#lib/server/shared/api-handler.js";

const BODY = '{"active":false}';

function jsonEvent(body: string, headers: Record<string, string> = {}): RequestEvent {
  const url = new URL("https://nojv.test/api/admin-mode");
  return {
    url,
    request: new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    }),
    locals: {
      requestId: "json-body",
      session: { id: "sess_1" },
      sessionUser: { id: "usr_1", platformRole: "student", isSuperAdmin: false },
      apiTokenActor: null,
    },
  } as unknown as RequestEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  exitAdminMode.mockResolvedValue(undefined);
});

describe("contract JSON body limit", () => {
  it("accepts a body under the default 1MB limit", async () => {
    const response = await handleApiRequest(jsonEvent(BODY));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ active: false });
    expect(exitAdminMode).toHaveBeenCalledExactlyOnceWith("sess_1");
  });

  it("rejects a declared content-length over the limit before reading the body", async () => {
    const response = await handleApiRequest(
      jsonEvent(BODY, { "content-length": String(JSON_BODY_LIMIT_BYTES + 1) }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(await response.json()).toMatchObject({ status: 413, code: "payload_too_large" });
    expect(exitAdminMode).not.toHaveBeenCalled();
  });

  it("validates actual bytes without a Content-Length header", async () => {
    const atLimit = BODY.padEnd(JSON_BODY_LIMIT_BYTES, " ");
    expect((await handleApiRequest(jsonEvent(atLimit))).status).toBe(200);
    exitAdminMode.mockClear();

    const overflow = jsonEvent(`${atLimit} `);
    expect(overflow.request.headers.has("content-length")).toBe(false);
    const response = await handleApiRequest(overflow);
    expect(response.status).toBe(413);
    expect(exitAdminMode).not.toHaveBeenCalled();
  });

  it("counts multi-byte characters as bytes", async () => {
    const padded = BODY.padEnd(JSON_BODY_LIMIT_BYTES - 1, " ");
    expect(padded.length).toBeLessThan(JSON_BODY_LIMIT_BYTES);
    const response = await handleApiRequest(jsonEvent(`${padded}\u00a0`));
    expect(response.status).toBe(413);
    expect(exitAdminMode).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON as a 400 without logging a server error", async () => {
    const response = await handleApiRequest(jsonEvent("{"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ status: 400, code: "invalid_request" });
    expect(exitAdminMode).not.toHaveBeenCalled();
    expect(loggerError).not.toHaveBeenCalled();
  });
});

describe("readFormData", () => {
  it("rejects streamed overflow and cancels before multipart parsing", async () => {
    const cancel = vi.fn();
    const request = new Request("http://localhost/upload", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=test" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(11));
        },
        cancel,
      }),
      duplex: "half",
    } as RequestInit);
    await expect(readFormData({ request } as never, 10)).rejects.toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects malformed multipart as 400 after the size check", async () => {
    const request = new Request("http://localhost/upload", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=test" },
      body: "bad multipart",
    });
    await expect(readFormData({ request } as never, 1024)).rejects.toMatchObject({
      status: 400,
    });
  });

  it("reads an allowed multipart upload", async () => {
    const form = new FormData();
    form.set("image", new File(["image"], "image.png", { type: "image/png" }));
    const request = new Request("http://localhost/upload", { method: "POST", body: form });
    const parsed = await readFormData({ request } as never, 1024);
    expect(await (parsed.get("image") as File).text()).toBe("image");
  });
});
