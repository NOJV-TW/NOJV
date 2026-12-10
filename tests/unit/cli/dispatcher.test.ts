import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { version } from "../../../packages/cli/package.json";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const entry = path.join(repo, "packages/cli/src/cli.ts");

let configDir: string;
let server: Server;
let apiUrl: string;
let closedUrl: string;

interface Run {
  code: number;
  stdout: string;
  stderr: string;
  json: Record<string, unknown> | null;
}

function nojv(args: string[], env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--import", "tsx", entry, ...args],
      {
        cwd: repo,
        env: {
          PATH: process.env.PATH ?? "",
          NOJV_CONFIG_DIR: configDir,
          NOJV_CACHE_DIR: configDir,
          NOJV_NO_UPDATE_CHECK: "1",
          ...env,
        },
      },
      (error, stdout, stderr) => {
        let json: Record<string, unknown> | null = null;
        try {
          json = JSON.parse(stdout) as Record<string, unknown>;
        } catch {
          json = null;
        }
        const code = error ? Number((error as { code?: number }).code ?? 1) : 0;
        resolve({ code, stdout, stderr, json });
      },
    );
  });
}

beforeAll(async () => {
  configDir = await mkdtemp(path.join(tmpdir(), "nojv-cli-dispatch-"));
  server = createServer((req, res) => {
    const status = Number(/p(\d{3})/.exec(req.url ?? "")?.[1] ?? 500);
    res.writeHead(status, {
      "content-type": "application/problem+json",
      ...(status === 429 ? { "retry-after": "17" } : {}),
    });
    res.end(
      JSON.stringify({
        status,
        code: `code_${String(status)}`,
        detail: `refused with ${String(status)}`,
        ...(status === 400 ? { issues: [{ path: ["title"], message: "Required" }] } : {}),
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  apiUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
  closedUrl = `http://127.0.0.1:${String((closed.address() as AddressInfo).port)}`;
  await new Promise((resolve) => closed.close(resolve));
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(configDir, { recursive: true, force: true });
});

describe("nojv dispatcher", { timeout: 30_000 }, () => {
  it("prints help and the version with exit 0", async () => {
    const help = await nojv([]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Usage: nojv <command> [options]");
    expect(help.stdout).toContain("courses members remove");
    await expect(nojv(["--version", "--json"])).resolves.toMatchObject({
      code: 0,
      json: { version },
    });
    const usage = await nojv(["courses", "delete", "--help"]);
    expect(usage.code).toBe(0);
    expect(usage.stdout).toMatch(/^Usage: nojv courses delete <courseId> --yes$/m);
    expect(usage.stdout).toMatch(/^ {2}--yes {2}Do it/m);
  });

  it("lists a bare group with exit 0, but refuses it under --json", async () => {
    const human = await nojv(["courses", "members"]);
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("Commands under nojv courses members:");
    const json = await nojv(["courses", "members", "--json"]);
    expect(json.code).toBe(2);
    expect(json.json).toMatchObject({
      error: { code: "invalid_usage", message: expect.stringMatching(/^Incomplete command/) },
    });
  });

  it.each([
    [["nosuch"], /^Unknown command: nojv nosuch\. Run `nojv --help`\.$/],
    [["courses", "nosuch"], /^Unknown command: nojv courses nosuch\.\n\nCommands under/],
    [["nosuch", "--help"], /^Unknown command/],
    [["problems", "show", "a", "b"], /^Unexpected argument: b\n\nUsage: nojv problems show/],
    [["posts", "list", "p1", "--bogus"], /Unknown option '--bogus'/],
    [["courses", "show"], /^Missing <courseId>\.$/],
  ])("exits 2 with a JSON usage error for %j", async (args, message) => {
    const result = await nojv([...args, "--json"], { NOJV_TOKEN: "t", NOJV_URL: apiUrl });
    expect(result.code).toBe(2);
    expect(result.json).toEqual({
      error: { code: "invalid_usage", message: expect.stringMatching(message) },
    });
  });

  it.each([
    [["--profile", "--json"]],
    [["--json", "--profile"]],
    [["--json", "whoami", "--profile"]],
    [["--profile=", "--json"]],
    [["--url", "--json"]],
    [["--json", "--url"]],
    [["--url=", "--json"]],
  ])("exits 2 with a JSON usage error for %j", async (args) => {
    const result = await nojv(args);
    expect(result.code).toBe(2);
    const flag = args.find((a) => a.startsWith("--profile") || a.startsWith("--url")) ?? "";
    expect(result.json).toEqual({
      error: {
        code: "invalid_usage",
        message: expect.stringContaining(flag.replace("=", "")),
      },
    });
  });

  it("exits 3 without a credential and 1 when the server cannot be reached", async () => {
    const anonymous = await nojv(["problems", "show", "p1", "--json", "--url", apiUrl]);
    expect(anonymous.code).toBe(3);
    expect(anonymous.json).toMatchObject({ error: { code: "unauthenticated" } });
    const offline = await nojv(["problems", "show", "p1", "--json", "--url", closedUrl], {
      NOJV_TOKEN: "t",
    });
    expect(offline.code).toBe(1);
    expect(offline.json).toMatchObject({
      error: { code: "network_error", message: `Cannot reach ${closedUrl}: ECONNREFUSED` },
    });
  });

  it.each([
    [400, 2],
    [401, 3],
    [403, 3],
    [404, 1],
    [429, 4],
    [500, 1],
  ])("maps an API %i to exit %i and passes the problem through", async (status, code) => {
    const result = await nojv(["problems", "show", `p${String(status)}`, "--json"], {
      NOJV_TOKEN: "t",
      NOJV_URL: apiUrl,
    });
    expect(result.code).toBe(code);
    expect(result.json).toMatchObject({
      error: {
        status,
        code: `code_${String(status)}`,
        detail: `refused with ${String(status)}`,
        ...(status === 429 ? { retryAfterSec: 17 } : {}),
      },
    });
  });

  it("prints API errors and their issues on stderr in human mode", async () => {
    const env = { NOJV_TOKEN: "t", NOJV_URL: apiUrl };
    const invalid = await nojv(["problems", "show", "p400"], env);
    expect(invalid.code).toBe(2);
    expect(invalid.stdout).toBe("");
    expect(invalid.stderr).toBe("error [code_400]: refused with 400\n  title: Required\n");
    const limited = await nojv(["problems", "show", "p429"], env);
    expect(limited.stderr).toBe("error [code_429]: refused with 429 Retry after 17s.\n");
  });
});
