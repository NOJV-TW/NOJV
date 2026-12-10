import { GetObjectCommand } from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";
import { parseRelativePath } from "@nojv/core";

import { getStorageEnv } from "./env";

function avatarKey(userId: string, filename: string): string {
  const parsed = parseRelativePath(filename);
  if (parsed.includes("/") || !parsed.endsWith(".webp")) {
    throw new Error("Avatar filename is invalid");
  }
  return `avatars/${userId}/${parsed}`;
}

export async function downloadUserAvatar(
  client: S3Client,
  userId: string,
  filename: string,
): Promise<Buffer> {
  const response = await client.send(
    new GetObjectCommand({
      Bucket: getStorageEnv().S3_BUCKET,
      Key: avatarKey(userId, filename),
    }),
  );
  if (!response.Body) {
    throw new Error(`No body returned for avatar ${userId}`);
  }
  return Buffer.from(await response.Body.transformToByteArray());
}
