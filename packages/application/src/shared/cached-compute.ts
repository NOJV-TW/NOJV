import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import type { getRedis } from "@nojv/redis";
import type { z } from "zod";

type RedisClient = ReturnType<typeof getRedis>;

const LOCK_TTL_SECONDS = 5;
const LOCK_POLL_ATTEMPTS = 5;
const LOCK_POLL_INTERVAL_MS = 80;
const RELEASE_LOCK_SCRIPT = `if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0`;

export async function readCachedJson<T>(
  redis: RedisClient,
  cacheKey: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  try {
    const cached = await redis.get(cacheKey);
    if (cached === null) return null;
    const parsed = schema.safeParse(JSON.parse(cached));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function getOrComputeCached<T>(input: {
  redis: RedisClient;
  cacheKey: string;
  lockKey: string;
  ttlSeconds: number;
  schema: z.ZodType<T>;
  compute: () => Promise<T>;
}): Promise<T> {
  const { redis, cacheKey, lockKey, ttlSeconds, schema, compute } = input;

  const cached = await readCachedJson(redis, cacheKey, schema);
  if (cached) return cached;

  const lockToken = randomUUID();
  let acquired: boolean;
  try {
    acquired = (await redis.set(lockKey, lockToken, "EX", LOCK_TTL_SECONDS, "NX")) === "OK";
  } catch {
    return compute();
  }

  if (!acquired) {
    for (let attempt = 0; attempt < LOCK_POLL_ATTEMPTS; attempt++) {
      await sleep(LOCK_POLL_INTERVAL_MS);
      const polled = await readCachedJson(redis, cacheKey, schema);
      if (polled) return polled;
    }
    return compute();
  }

  try {
    const result = await compute();
    await redis.set(cacheKey, JSON.stringify(result), "EX", ttlSeconds).catch(() => undefined);
    return result;
  } finally {
    await redis.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, lockToken).catch(() => undefined);
  }
}
