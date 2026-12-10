import {
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";

import { getStorageEnv } from "./env";

const DELETE_BATCH_SIZE = 1000;

export async function getText(client: S3Client, key: string): Promise<string> {
  const response = await client.send(
    new GetObjectCommand({
      Bucket: getStorageEnv().S3_BUCKET,
      Key: key,
    }),
  );
  if (!response.Body) {
    throw new Error(`No body returned for object ${key}`);
  }
  return response.Body.transformToString("utf-8");
}

export async function listByPrefix(
  client: S3Client,
  prefix: string,
  options: { abortSignal?: AbortSignal } = {},
): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | undefined;

  do {
    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: getStorageEnv().S3_BUCKET,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
      options.abortSignal ? { abortSignal: options.abortSignal } : undefined,
    );

    for (const object of response.Contents ?? []) {
      if (typeof object.Key === "string") {
        keys.push(object.Key);
      }
    }

    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);

  return keys;
}

export async function deleteBlob(client: S3Client, key: string): Promise<void> {
  await client.send(
    new DeleteObjectCommand({
      Bucket: getStorageEnv().S3_BUCKET,
      Key: key,
    }),
  );
}

export async function deleteBlobsByPrefix(client: S3Client, prefix: string): Promise<void> {
  let continuationToken: string | undefined;

  do {
    const listResponse = await client.send(
      new ListObjectsV2Command({
        Bucket: getStorageEnv().S3_BUCKET,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );

    const contents = listResponse.Contents ?? [];
    const keys = contents
      .map((object) => object.Key)
      .filter((key): key is string => typeof key === "string");

    for (let i = 0; i < keys.length; i += DELETE_BATCH_SIZE) {
      const batch = keys.slice(i, i + DELETE_BATCH_SIZE);
      await client.send(
        new DeleteObjectsCommand({
          Bucket: getStorageEnv().S3_BUCKET,
          Delete: {
            Objects: batch.map((key) => ({ Key: key })),
            Quiet: true,
          },
        }),
      );
    }

    continuationToken = listResponse.IsTruncated
      ? listResponse.NextContinuationToken
      : undefined;
  } while (continuationToken);
}
