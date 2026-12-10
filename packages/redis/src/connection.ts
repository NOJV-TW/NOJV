import Redis from "ioredis";

let _redis: Redis | undefined;

function assertSupportedRedisUrl(redisUrl: string): string {
  const url = new URL(redisUrl);
  if (url.protocol !== "redis:") {
    throw new Error(
      `REDIS_URL: unsupported protocol "${url.protocol}" — only redis:// is wired up (no TLS / rediss support)`,
    );
  }
  if (url.pathname !== "" && url.pathname !== "/" && url.pathname !== "/0") {
    throw new Error(
      `REDIS_URL: DB index "${url.pathname}" is not supported — connections always use DB 0`,
    );
  }
  return redisUrl;
}

function withErrorHandler(client: Redis): Redis {
  client.on("error", (err: unknown) => {
    console.error(
      "[redis] connection error:",
      err instanceof Error ? err.message : String(err),
    );
  });
  return client;
}

function defaultRedisUrl(): string {
  return assertSupportedRedisUrl(process.env.REDIS_URL ?? "redis://localhost:6379");
}

export function getRedis(): Redis {
  _redis ??= withErrorHandler(new Redis(defaultRedisUrl(), { protocol: 2 }));
  return _redis;
}

export function createSubscriber(redisUrl: string): Redis {
  return withErrorHandler(new Redis(assertSupportedRedisUrl(redisUrl), { protocol: 2 }));
}

export function createRateLimiterConnection(): Redis {
  return withErrorHandler(
    new Redis(defaultRedisUrl(), {
      protocol: 2,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    }),
  );
}
