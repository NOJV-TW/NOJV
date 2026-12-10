import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchRemoteImage } = vi.hoisted(() => ({ fetchRemoteImage: vi.fn() }));
vi.mock("#lib/server/remote-image.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/server/remote-image.js")>()),
  fetchRemoteImage,
}));
vi.mock("#lib/server/shared/rate-limiter.js", () => ({}));

import { resolveImageUpload } from "#lib/server/image-upload.js";
import { RemoteImageError } from "#lib/server/remote-image.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
const HOST = "nojv.example";
const file = () => new File([PNG], "cat.png", { type: "image/png" });

beforeEach(() => {
  vi.clearAllMocks();
  fetchRemoteImage.mockResolvedValue({ body: PNG, contentType: "image/png" });
});

describe("image upload input", () => {
  it("imports a URL through the SSRF-safe bounded fetcher", async () => {
    await expect(
      resolveImageUpload({ url: " https://images.example/cat.png " }, HOST),
    ).resolves.toEqual({ buffer: PNG, contentType: "image/png" });
    expect(fetchRemoteImage).toHaveBeenCalledWith("https://images.example/cat.png", {
      forbiddenHostname: HOST,
    });
  });

  it("retains the local file upload path", async () => {
    await expect(resolveImageUpload({ image: file() }, HOST)).resolves.toEqual({
      buffer: PNG,
      contentType: "image/png",
    });
    expect(fetchRemoteImage).not.toHaveBeenCalled();
  });

  it.each([
    ["neither", {}],
    ["both", { image: file(), url: "https://images.example/cat.png" }],
    ["empty", { url: " " }],
    ["file-url", { url: file() }],
    ["list-url", { url: ["https://images.example/a.png", "https://images.example/b.png"] }],
  ])("rejects %s input before fetch", async (_name, input) => {
    await expect(resolveImageUpload(input, HOST)).rejects.toMatchObject({ status: 400 });
    expect(fetchRemoteImage).not.toHaveBeenCalled();
  });

  it.each([
    ["blocked", 400],
    ["invalid_url", 400],
    ["invalid_type", 400],
    ["redirect", 400],
    ["too_large", 413],
    ["upstream", 502],
  ] as const)("reports %s fetch failures", async (code, status) => {
    fetchRemoteImage.mockRejectedValue(new RemoteImageError(code, "Fetch failed"));
    await expect(
      resolveImageUpload({ url: "https://images.example/cat.png" }, HOST),
    ).rejects.toMatchObject({ status });
  });
});
