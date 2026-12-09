import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  WASM_OJ_SERVER_VERSION,
  WASM_OJ_TOOLCHAIN_VERSION,
  assertNodeVersion,
  judgeDir,
  toolchainsFor,
} from "../../../packages/cli/src/judge/runtime";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("judge runtime location", () => {
  it("lives under NOJV_CACHE_DIR, pinned by the server version", () => {
    vi.stubEnv("NOJV_CACHE_DIR", "/tmp/nojv-cache");
    expect(judgeDir()).toBe(
      path.join("/tmp/nojv-cache", "judge", `wasm-oj-${WASM_OJ_SERVER_VERSION}`),
    );
  });

  it.skipIf(process.platform === "win32")("falls back to XDG_CACHE_HOME, then ~/.cache", () => {
    vi.stubEnv("NOJV_CACHE_DIR", "");
    vi.stubEnv("XDG_CACHE_HOME", "/xdg");
    expect(judgeDir()).toBe(
      path.join("/xdg", "nojv", "judge", `wasm-oj-${WASM_OJ_SERVER_VERSION}`),
    );
    vi.stubEnv("XDG_CACHE_HOME", undefined);
    expect(judgeDir()).toBe(
      path.join(homedir(), ".cache", "nojv", "judge", `wasm-oj-${WASM_OJ_SERVER_VERSION}`),
    );
  });
});

describe("judge runtime pins", () => {
  it("match the versions the web app's browser Test uses", () => {
    const web = JSON.parse(
      readFileSync(path.resolve(__dirname, "../../../apps/web/package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(web.dependencies["@wasm-oj/browser"]).toBe(WASM_OJ_SERVER_VERSION);
    for (const id of ["clang", "go", "java", "javascript", "python", "rust"]) {
      expect(web.dependencies[`@wasm-oj/toolchain-${id}`]).toBe(WASM_OJ_TOOLCHAIN_VERSION);
    }
  });

  it("installs one toolchain per toolchain family", () => {
    expect(toolchainsFor(["cpp", "c", "python", "typescript", "javascript"])).toEqual([
      "clang",
      "javascript",
      "python",
    ]);
  });
});

describe("Node version gate", () => {
  it("accepts the minimum and later versions", () => {
    expect(() => assertNodeVersion("24.18.0")).not.toThrow();
    expect(() => assertNodeVersion("24.23.1")).not.toThrow();
    expect(() => assertNodeVersion("26.1.0")).not.toThrow();
  });

  it("rejects older Node with exit code 1 and a clear message", () => {
    expect(() => assertNodeVersion("24.17.9")).toThrow(/Node\.js 24\.18\.0 or later/);
    expect(() => assertNodeVersion("22.12.0")).toThrow(
      expect.objectContaining({ exitCode: 1, code: "node_too_old" }),
    );
  });
});
