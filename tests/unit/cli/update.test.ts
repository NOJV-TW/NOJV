import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { UNRELEASED_CLIENT_VERSION } from "@nojv/core/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { version } from "../../../packages/cli/package.json";
import { updateCommands } from "../../../packages/cli/src/commands/update";
import { Context } from "../../../packages/cli/src/lib/command";
import { notifyIfOutdated } from "../../../packages/cli/src/lib/update-check";

let cacheDir: string;
const fetchMock = vi.fn(() => Promise.resolve(Response.json({ version: "9.9.9" })));

beforeEach(async () => {
  cacheDir = await mkdtemp(path.join(tmpdir(), "nojv-update-"));
  vi.stubEnv("NOJV_CACHE_DIR", cacheDir);
  vi.stubEnv("CI", "");
  vi.stubEnv("NOJV_NO_UPDATE_CHECK", "");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(process.stderr, "isTTY");
  fetchMock.mockClear();
  await rm(cacheDir, { recursive: true, force: true });
});

describe("an unreleased build from source", () => {
  it("is what the repository holds; releases stamp the version from the tag", () => {
    expect(version).toBe(UNRELEASED_CLIENT_VERSION);
  });

  it("is not reported as outdated by the update check", async () => {
    Object.defineProperty(process.stderr, "isTTY", { value: true, configurable: true });
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    await notifyIfOutdated();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
  });

  it("is not upgraded by `nojv update`", async () => {
    const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const [update] = updateCommands;
    const result = await update!.run(new Context(false, "test", undefined, cacheDir), {}, []);
    expect(result).toEqual({
      current: UNRELEASED_CLIENT_VERSION,
      latest: null,
      updated: false,
    });
    expect(String(out.mock.calls[0]?.[0])).toContain("is a build from source");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
