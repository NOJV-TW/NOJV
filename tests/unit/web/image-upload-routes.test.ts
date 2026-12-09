import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireApiAuth: vi.fn(),
  readImageUpload: vi.fn(),
  uploadUserContentImage: vi.fn(),
}));
vi.mock("#lib/server/auth.js", () => ({ requireApiAuth: mocks.requireApiAuth }));
vi.mock("#lib/server/shared/api-handler.js", () => ({
  writeApiHandler: (handler: unknown) => handler,
}));
vi.mock("#lib/server/image-upload.js", () => ({ readImageUpload: mocks.readImageUpload }));
vi.mock("#lib/server/storage/user-content-image.js", () => ({
  uploadUserContentImage: mocks.uploadUserContentImage,
}));

const { POST: userUpload } =
  await import("../../../apps/web/src/routes/api/uploads/image/+server.js");
const actor = { userId: "author", platformRole: "student", username: "author" };
const userEvent = {} as Parameters<typeof userUpload>[0];
const image = { buffer: Buffer.from("image"), contentType: "image/png" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireApiAuth.mockReturnValue(actor);
  mocks.readImageUpload.mockResolvedValue(image);
  mocks.uploadUserContentImage.mockResolvedValue(
    "/api/storage/user-content-images/author/a.png",
  );
});

describe("owned image upload routes", () => {
  it("uploads generic images under the authenticated author", async () => {
    const response = await userUpload(userEvent);
    expect(await response.json()).toEqual({
      url: "/api/storage/user-content-images/author/a.png",
    });
    expect(mocks.uploadUserContentImage).toHaveBeenCalledWith(
      "author",
      image.buffer,
      image.contentType,
    );
  });
  it("authenticates uploads before reading or fetching", async () => {
    mocks.requireApiAuth.mockImplementation(() => {
      throw new Error("Unauthorized");
    });
    await expect(userUpload(userEvent)).rejects.toThrow("Unauthorized");
    expect(mocks.readImageUpload).not.toHaveBeenCalled();
  });
});
