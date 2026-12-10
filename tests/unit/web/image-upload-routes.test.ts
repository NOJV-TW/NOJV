import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireApiAuth: vi.fn(),
  fetchRemoteImage: vi.fn(),
  uploadUserContentImage: vi.fn(),
}));
vi.mock("#lib/server/auth.js", () => ({ requireApiAuth: mocks.requireApiAuth }));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: async () => "allowed" },
  writeApiRateLimiter: { consume: async () => "allowed" },
  draftApiRateLimiter: { consume: async () => "allowed" },
}));
vi.mock("#lib/server/logger.js", () => ({ createLogger: () => ({ error: vi.fn() }) }));
vi.mock("#lib/server/remote-image.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/server/remote-image.js")>()),
  fetchRemoteImage: mocks.fetchRemoteImage,
}));
vi.mock("#lib/server/storage/user-content-image.js", () => ({
  uploadUserContentImage: mocks.uploadUserContentImage,
}));

import { handleApiRequest } from "#lib/server/api/handler.js";
import { MAX_IMAGE_SIZE } from "#lib/server/shared/file-validation.js";

const actor = { userId: "author", platformRole: "student", username: "author" };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
const STORED = "/api/storage/user-content-images/author/a.png";

function userEvent(form: FormData, signedIn = true): RequestEvent {
  const url = new URL("https://nojv.example/api/uploads/image");
  return {
    url,
    request: new Request(url, { method: "POST", body: form }),
    locals: {
      requestId: "image-upload",
      sessionUser: signedIn ? { id: "author" } : null,
      apiTokenActor: null,
    },
    getClientAddress: () => "127.0.0.1",
  } as unknown as RequestEvent;
}
const userUpload = (event: RequestEvent) => handleApiRequest(event);

function urlForm(...urls: string[]): FormData {
  const form = new FormData();
  for (const url of urls) form.append("url", url);
  return form;
}
function fileForm(): FormData {
  const form = new FormData();
  form.set("image", new File([PNG], "cat.png", { type: "image/png" }));
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireApiAuth.mockReturnValue(actor);
  mocks.fetchRemoteImage.mockResolvedValue({ body: PNG, contentType: "image/png" });
  mocks.uploadUserContentImage.mockResolvedValue(STORED);
});

describe("owned image upload routes", () => {
  it("uploads generic images under the authenticated author", async () => {
    const response = await userUpload(userEvent(fileForm()));
    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toBe(STORED);
    expect(await response.json()).toEqual({ url: STORED });
    expect(mocks.uploadUserContentImage).toHaveBeenCalledWith("author", PNG, "image/png");
    expect(mocks.fetchRemoteImage).not.toHaveBeenCalled();
  });

  it("copies a remote image while forbidding the site's own hostname", async () => {
    const response = await userUpload(userEvent(urlForm("https://images.example/cat.png")));
    expect(await response.json()).toEqual({ url: STORED });
    expect(mocks.fetchRemoteImage).toHaveBeenCalledWith("https://images.example/cat.png", {
      forbiddenHostname: "nojv.example",
    });
    expect(mocks.uploadUserContentImage).toHaveBeenCalledWith("author", PNG, "image/png");
  });

  it("authenticates uploads before reading or fetching", async () => {
    const response = await userUpload(
      userEvent(urlForm("https://images.example/cat.png"), false),
    );
    expect(response.status).toBe(401);
    expect(mocks.requireApiAuth).not.toHaveBeenCalled();
    expect(mocks.fetchRemoteImage).not.toHaveBeenCalled();
    expect(mocks.uploadUserContentImage).not.toHaveBeenCalled();
  });

  it("bounds the form body before fetching a remote image", async () => {
    const oversized = userEvent(urlForm("https://images.example/cat.png"));
    oversized.request.headers.set("content-length", String(MAX_IMAGE_SIZE + 64 * 1024 + 1));
    const response = await userUpload(oversized);
    expect(response.status).toBe(413);
    expect(mocks.fetchRemoteImage).not.toHaveBeenCalled();
    expect(mocks.uploadUserContentImage).not.toHaveBeenCalled();
  });

  it.each(["neither", "both", "duplicate", "empty", "file-url"])(
    "rejects %s input before fetch",
    async (input) => {
      const form = new FormData();
      if (input === "both") {
        form.append("image", new File([PNG], "cat.png", { type: "image/png" }));
        form.append("url", "https://images.example/cat.png");
      }
      if (input === "duplicate") {
        form.append("url", "https://images.example/a.png");
        form.append("url", "https://images.example/b.png");
      }
      if (input === "empty") form.append("url", " ");
      if (input === "file-url") form.append("url", new File([PNG], "cat.png"));
      const response = await userUpload(userEvent(form));
      expect(response.status).toBe(400);
      expect(mocks.fetchRemoteImage).not.toHaveBeenCalled();
      expect(mocks.uploadUserContentImage).not.toHaveBeenCalled();
    },
  );
});
