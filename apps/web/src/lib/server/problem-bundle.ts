import { HttpError, ValidationError } from "@nojv/application";

import { readBodyWithinLimit } from "./shared/api-handler";

export const MAX_BUNDLE_UPLOAD_BYTES = 60 * 1024 * 1024;

export function bundleFileName(problemId: string): string {
  return `problem-${problemId}.zip`;
}

export async function readBundleUpload(source: Request | Blob): Promise<Buffer> {
  const bytes =
    source instanceof Request
      ? await readBodyWithinLimit(source, MAX_BUNDLE_UPLOAD_BYTES)
      : Buffer.from(await source.arrayBuffer());
  if (bytes.byteLength === 0)
    throw new ValidationError("Empty bundle.", { code: "empty_bundle" });
  if (bytes.byteLength > MAX_BUNDLE_UPLOAD_BYTES) {
    throw new HttpError(`Bundle exceeds ${String(MAX_BUNDLE_UPLOAD_BYTES)} bytes.`, 413);
  }
  return bytes;
}
