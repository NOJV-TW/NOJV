import { mkdtemp, rm } from "node:fs/promises";
import * as os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NojvClient } from "../../../packages/cli/src/lib/client";
import { Context } from "../../../packages/cli/src/lib/command";
import { CliError, NojvApiError } from "../../../packages/cli/src/lib/errors";

const mocks = vi.hoisted(() => ({
  sleep: vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve()),
  hostname: vi.fn(() => "host"),
  me: vi.fn(() => Promise.resolve({ username: "alice", name: "Alice" })),
}));

vi.mock("node:timers/promises", () => ({ setTimeout: mocks.sleep }));

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof os>()),
  hostname: mocks.hostname,
}));

vi.mock("../../../packages/cli/src/lib/client", () => ({
  createClient: () => ({ me: { get: mocks.me } }),
}));

const { authCommands } = await import("../../../packages/cli/src/commands/auth");
const login = authCommands.find((command) => command.path.join(" ") === "auth login");
if (!login) throw new Error("auth login is registered");

const grant = {
  deviceCode: "device",
  userCode: "ABCD-EFGH",
  verificationUri: "http://localhost:5173/device",
  verificationUriComplete: "http://localhost:5173/device?code=ABCD-EFGH",
  interval: 5,
  expiresIn: 900,
};

function apiError(status: number, code: string, retryAfterSec: number | null = null) {
  return new NojvApiError({ status, code }, retryAfterSec);
}

class DeviceContext extends Context {
  constructor(private readonly anon: unknown) {
    super(true, "test", "http://localhost:5173", process.cwd());
  }

  override anonClient(): Promise<NojvClient> {
    return Promise.resolve(this.anon as NojvClient);
  }
}

let configDir: string;

beforeEach(async () => {
  configDir = await mkdtemp(path.join(os.tmpdir(), "nojv-auth-"));
  vi.stubEnv("NOJV_CONFIG_DIR", configDir);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  mocks.sleep.mockClear();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(configDir, { recursive: true, force: true });
});

describe("auth login device flow", () => {
  it("backs off on 429 for the server's Retry-After and keeps polling", async () => {
    const token = vi
      .fn()
      .mockRejectedValueOnce(apiError(400, "authorization_pending"))
      .mockRejectedValueOnce(apiError(429, "rate_limited", 60))
      .mockResolvedValueOnce({ accessToken: "issued" });
    const ctx = new DeviceContext({
      deviceAuthorizations: { start: () => Promise.resolve(grant), token },
    });

    const result = await login.run(ctx, { "no-browser": true }, []);

    expect(result).toMatchObject({ user: { username: "alice" } });
    expect(token).toHaveBeenCalledTimes(3);
    expect(mocks.sleep.mock.calls.map(([ms]) => ms)).toEqual([5000, 5000, 60000, 5000]);
  });

  it("keeps polling through a dropped connection or a server error", async () => {
    const token = vi
      .fn()
      .mockRejectedValueOnce(new CliError("Cannot reach the server", 1, "network_error"))
      .mockRejectedValueOnce(apiError(502, "http_error"))
      .mockResolvedValueOnce({ accessToken: "issued" });
    const ctx = new DeviceContext({
      deviceAuthorizations: { start: () => Promise.resolve(grant), token },
    });

    const result = await login.run(ctx, { "no-browser": true }, []);

    expect(result).toMatchObject({ user: { username: "alice" } });
    expect(token).toHaveBeenCalledTimes(3);
  });

  it("caps the client name at the contract's 80 characters", async () => {
    mocks.hostname.mockReturnValueOnce("h".repeat(200));
    const start = vi.fn(() => Promise.resolve(grant));
    const ctx = new DeviceContext({
      deviceAuthorizations: {
        start,
        token: () => Promise.resolve({ accessToken: "issued" }),
      },
    });

    await login.run(ctx, { "no-browser": true }, []);

    expect(start).toHaveBeenCalledWith({ clientName: `nojv on ${"h".repeat(72)}` });
  });
});
