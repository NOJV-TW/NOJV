import { error, type RequestEvent } from "@sveltejs/kit";

import { fetchRemoteImage, RemoteImageError } from "./remote-image";
import { readFormData } from "./shared/api-handler";
import { MAX_IMAGE_SIZE, readUploadedImage } from "./shared/file-validation";

export const MAX_IMAGE_UPLOAD_BODY_BYTES = MAX_IMAGE_SIZE + 64 * 1024;

export async function readImageUpload(event: RequestEvent) {
  const form = await readFormData(event, MAX_IMAGE_UPLOAD_BODY_BYTES);
  const images = form.getAll("image");
  const urls = form.getAll("url");
  if (images.length + urls.length !== 1) {
    error(400, "Provide either one image file or one remote image URL.");
  }
  return resolveImageUpload({ image: images[0], url: urls[0] }, event.url.hostname);
}

export async function resolveImageUpload(
  input: { image?: unknown; url?: unknown },
  forbiddenHostname: string,
) {
  if ((input.image === undefined) === (input.url === undefined)) {
    error(400, "Provide either one image file or one remote image URL.");
  }
  if (input.image !== undefined) return readUploadedImage(input.image);

  const url = input.url;
  if (typeof url !== "string" || !url.trim()) error(400, "Invalid remote image URL.");
  try {
    const { body, contentType } = await fetchRemoteImage(url.trim(), { forbiddenHostname });
    return { buffer: body, contentType };
  } catch (reason) {
    if (reason instanceof RemoteImageError) {
      const status = reason.code === "too_large" ? 413 : reason.code === "upstream" ? 502 : 400;
      error(status, "Remote image unavailable.");
    }
    throw reason;
  }
}
