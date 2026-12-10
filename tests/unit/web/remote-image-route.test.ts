import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiConsume, fetchConsume, fetchRemoteImage } = vi.hoisted(() => ({
  apiConsume: vi.fn(),
  fetchConsume: vi.fn(),
  fetchRemoteImage: vi.fn(),
}));

vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  apiRateLimiter: { consume: apiConsume },
  writeApiRateLimiter: { consume: vi.fn() },
  registryTokenRateLimiter: { consume: vi.fn() },
  remoteAssetFetchRateLimiter: { consume: fetchConsume, duration: 60 },
}));

vi.mock("#lib/server/remote-image.js", () => ({
  RemoteImageError: class RemoteImageError extends Error {},
  fetchRemoteImage,
  normalizeRemoteImageUrl: (rawUrl: string) => new URL(rawUrl),
}));

const { GET } = await import("../../../apps/web/src/routes/api/images/proxy/+server.js");

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const IMAGE = { body: PNG, contentType: "image/png" };

function event(
  query = "?url=https%3A%2F%2Fimages.example%2Fcat.png",
  authenticated = true,
): Parameters<typeof GET>[0] {
  const url = new URL(`https://nojv.example/api/images/proxy${query}`);
  return {
    getClientAddress: () => "203.0.113.5",
    locals: {
      sessionUser: authenticated
        ? {
            id: "viewer",
            name: "Viewer",
            email: "viewer@example.com",
            emailVerified: true,
            username: null,
            platformRole: "student",
          }
        : null,
      apiTokenActor: null,
    },
    request: new Request(url),
    url,
  } as unknown as Parameters<typeof GET>[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  apiConsume.mockResolvedValue("allowed");
  fetchConsume.mockResolvedValue("allowed");
  fetchRemoteImage.mockResolvedValue(IMAGE);
});

describe("remote image proxy route", () => {
  it("relays for an authenticated viewer without requiring a completed profile", async () => {
    const response = await GET(event());

    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("private, max-age=300");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(fetchConsume).toHaveBeenCalledWith("u:viewer");
    expect(fetchRemoteImage).toHaveBeenCalledWith(
      "https://images.example/cat.png",
      expect.objectContaining({ forbiddenHostname: "nojv.example" }),
    );
  });

  it("rejects anonymous viewers before an outbound request", async () => {
    expect(await GET(event(undefined, false))).toMatchObject({ status: 401 });
    expect(fetchRemoteImage).not.toHaveBeenCalled();
    expect(fetchConsume).not.toHaveBeenCalled();
  });

  it("fails closed for a missing URL or unavailable relay limiter", async () => {
    await expect(GET(event(""))).resolves.toMatchObject({ status: 400 });

    fetchConsume.mockResolvedValue("unavailable");
    await expect(GET(event())).resolves.toMatchObject({ status: 503 });
    expect(fetchRemoteImage).not.toHaveBeenCalled();
  });

  it("bounds relay requests per viewer", async () => {
    fetchConsume.mockResolvedValue("limited");
    const response = await GET(event());
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(fetchRemoteImage).not.toHaveBeenCalled();
  });

  it("redirects an absolute first-party image without contacting the network", async () => {
    await expect(
      GET(event("?url=https%3A%2F%2Fnojv.example%2Fapi%2Fstorage%2Fimage.png")),
    ).rejects.toMatchObject({
      status: 307,
      location: "https://nojv.example/api/storage/image.png",
    });
    expect(fetchRemoteImage).not.toHaveBeenCalled();
  });
});
