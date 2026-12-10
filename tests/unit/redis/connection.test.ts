import { afterEach, describe, expect, it, vi } from "vitest";

import { createRateLimiterConnection } from "../../../packages/redis/src/connection";

describe("createRateLimiterConnection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("passes a decoded ACL username and password to ioredis", () => {
    vi.stubEnv("REDIS_URL", "redis://app%2Duser:p%40ss%2Fw@redis.internal:6380/0");
    const client = createRateLimiterConnection();
    expect(client.options).toMatchObject({
      host: "redis.internal",
      port: 6380,
      username: "app-user",
      password: "p@ss/w",
      protocol: 2,
    });
    client.disconnect();
  });

  it("keeps the default port and no credentials for a bare URL", () => {
    vi.stubEnv("REDIS_URL", "redis://localhost");
    const client = createRateLimiterConnection();
    expect(client.options).toMatchObject({ host: "localhost", port: 6379, db: 0 });
    expect(client.options.password).toBeFalsy();
    client.disconnect();
  });

  it.each(["rediss://localhost:6379", "redis://localhost:6379/2"])("rejects %s", (url) => {
    vi.stubEnv("REDIS_URL", url);
    expect(() => createRateLimiterConnection()).toThrow(/REDIS_URL/);
  });
});
