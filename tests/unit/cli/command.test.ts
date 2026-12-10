import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { confirm, Context } from "../../../packages/cli/src/lib/command";
import { saveProfile } from "../../../packages/cli/src/lib/config";
import {
  CliError,
  errorBody,
  exitCodeFor,
  NojvApiError,
  UsageError,
} from "../../../packages/cli/src/lib/errors";

let configDir: string;

beforeEach(async () => {
  configDir = await mkdtemp(path.join(tmpdir(), "nojv-cli-config-"));
  vi.stubEnv("NOJV_CONFIG_DIR", configDir);
  vi.stubEnv("NOJV_URL", undefined);
  vi.stubEnv("NOJV_TOKEN", undefined);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(configDir, { recursive: true, force: true });
});

describe("confirm", () => {
  it("previews without --yes: the result plus dryRun, and a hint on stdout", () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const ctx = new Context(false, "default", undefined);
    expect(confirm(ctx, {}, "delete post p1", { deleted: false, post: { id: "p1" } })).toEqual({
      deleted: false,
      post: { id: "p1" },
      dryRun: true,
    });
    expect(write).toHaveBeenCalledWith(
      "Would delete post p1. Run again with --yes to do it.\n",
    );
  });

  it("prints nothing in JSON mode and returns null with --yes", () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const ctx = new Context(true, "default", undefined);
    expect(confirm(ctx, { yes: false }, "x", { removed: false })).toEqual({
      removed: false,
      dryRun: true,
    });
    expect(confirm(ctx, { yes: true }, "x", { removed: false })).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});

describe("Context.url", () => {
  it("prefers the flag, then NOJV_URL, then the profile, then nojv.tw", async () => {
    await expect(
      new Context(true, "default", "https://judge.example/some/path").url(),
    ).resolves.toBe("https://judge.example");
    await expect(new Context(true, "default", undefined).url()).resolves.toBe(
      "https://nojv.tw",
    );
    await saveProfile("default", { url: "https://profile.example", token: "t" });
    await expect(new Context(true, "default", undefined).url()).resolves.toBe(
      "https://profile.example",
    );
    vi.stubEnv("NOJV_URL", "https://env.example");
    await expect(new Context(true, "default", undefined).url()).resolves.toBe(
      "https://env.example",
    );
  });

  it("allows plain http only for loopback hosts", async () => {
    for (const url of ["http://localhost:5173", "http://127.0.0.1:8080", "http://[::1]:3000"]) {
      await expect(new Context(true, "default", url).url()).resolves.toBe(url);
    }
    await expect(new Context(true, "default", "http://judge.example").url()).rejects.toThrow(
      new UsageError(
        "The server must use https (http only for localhost): http://judge.example",
      ),
    );
    await expect(new Context(true, "default", "ftp://localhost").url()).rejects.toThrow(
      UsageError,
    );
    await expect(new Context(true, "default", "not a url").url()).rejects.toThrow(
      "Invalid server URL: not a url",
    );
  });
});

describe("Context.client", () => {
  it("refuses with exit 3 when there is no credential for the server", async () => {
    const missing = new Context(true, "default", "https://judge.example").client();
    await expect(missing).rejects.toMatchObject({ code: "unauthenticated", exitCode: 3 });
    await saveProfile("default", { url: "https://other.example", token: "t" });
    await expect(
      new Context(true, "default", "https://judge.example").client(),
    ).rejects.toThrow(
      "Not signed in to https://judge.example. Run `nojv auth login`. The stored sign-in belongs to https://other.example.",
    );
  });

  it("uses NOJV_TOKEN or the profile stored for the same server", async () => {
    vi.stubEnv("NOJV_TOKEN", "from-env");
    await expect(
      new Context(true, "default", "https://judge.example").client(),
    ).resolves.toBeDefined();
    vi.stubEnv("NOJV_TOKEN", undefined);
    await saveProfile("work", { url: "https://judge.example/", token: "stored" });
    await expect(
      new Context(true, "work", "https://judge.example").client(),
    ).resolves.toBeDefined();
  });
});

describe("exitCodeFor and errorBody", () => {
  const api = (status: number, retryAfterSec: number | null = null) =>
    new NojvApiError({ status, code: `c${String(status)}`, detail: "nope" }, retryAfterSec);

  it.each([
    [new UsageError("bad"), 2],
    [new CliError("Not signed in.", 3, "unauthenticated"), 3],
    [new CliError("Cannot reach http://127.0.0.1:1: ECONNREFUSED", 1, "network_error"), 1],
    [api(400), 2],
    [api(422), 2],
    [api(401), 3],
    [api(403), 3],
    [api(429, 30), 4],
    [api(404), 1],
    [api(409), 1],
    [api(500), 1],
    [new Error("boom"), 1],
    ["thrown string", 1],
  ])("maps %s to exit %i", (error, code) => {
    expect(exitCodeFor(error)).toBe(code);
  });

  it("shapes the JSON error document", () => {
    expect(errorBody(new UsageError("Missing --title."))).toEqual({
      error: { code: "invalid_usage", message: "Missing --title." },
    });
    expect(errorBody(api(429, 30))).toEqual({
      error: { status: 429, code: "c429", detail: "nope", retryAfterSec: 30 },
    });
    expect(errorBody(new Error("boom"))).toEqual({
      error: { code: "internal_error", message: "boom" },
    });
  });
});
