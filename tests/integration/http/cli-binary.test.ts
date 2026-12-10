import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { apiTokenDomain } from "@nojv/application";

import { createTestProblem, createTestUser, testPrisma } from "../../fixtures/factories";
import { callRoute, stubDomainOrchestration } from "./_harness";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const catchAll = await import("../../../apps/web/src/routes/api/[...rest]/+server");

const bin = fileURLToPath(new URL("../../../packages/cli/dist/cli.mjs", import.meta.url));

let server: Server;
let url: string;
let home: string;

beforeAll(async () => {
  home = await realpath(await mkdtemp(path.join(tmpdir(), "nojv-cli-binary-")));
  server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const headers = Object.fromEntries(
        Object.entries(req.headers).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === "string" &&
            !["host", "connection", "content-length"].includes(entry[0]),
        ),
      );
      const response = await callRoute({
        path: req.url ?? "/",
        module: catchAll,
        method: req.method ?? "GET",
        headers,
        ...(body.length > 0 ? { rawBody: new Uint8Array(body) } : {}),
      });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    })().catch((error: unknown) => {
      console.error(error);
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("Internal error");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(home, { recursive: true, force: true });
});

beforeEach(async () => {
  await stubDomainOrchestration();
  vi.stubEnv("SANDBOX_IMAGE", `sandbox@sha256:${"a".repeat(64)}`);
  vi.stubEnv("SUBMIT_COOLDOWN_MIN_SEC", "30");
});

interface Run {
  code: number;
  json: Record<string, unknown>;
  stderr: string;
}

function nojv(token: string | null, args: string[], cwd = home): Promise<Run> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [bin, ...args, "--json"],
      {
        cwd,
        env: {
          PATH: process.env.PATH ?? "",
          NOJV_URL: url,
          NOJV_CONFIG_DIR: path.join(home, "config"),
          NOJV_NO_UPDATE_CHECK: "1",
          ...(token ? { NOJV_TOKEN: token } : {}),
        },
      },
      (error, stdout, stderr) => {
        try {
          resolve({
            code: error ? Number((error as { code?: number }).code ?? 1) : 0,
            json: JSON.parse(stdout) as Record<string, unknown>,
            stderr,
          });
        } catch {
          reject(new Error(`nojv ${args.join(" ")} printed no JSON:\n${stdout}\n${stderr}`));
        }
      },
    );
  });
}

async function signIn(platformRole: "student" | "teacher" = "student") {
  const user = await createTestUser({ platformRole });
  const { token } = await apiTokenDomain.createApiToken({
    expiresInDays: 30,
    name: "integration",
    userId: user.id,
  });
  return { user, token };
}

describe("the built nojv CLI against the API", () => {
  it("reads a problem, opens a workspace, submits without testing and shows status", async () => {
    const student = await signIn();
    const problem = await createTestProblem();

    const shown = await nojv(student.token, ["problems", "show", problem.id]);
    expect(shown.code).toBe(0);
    expect(shown.json).toMatchObject({ id: problem.id, title: problem.title });

    const opened = await nojv(student.token, [
      "open",
      problem.id,
      "--language",
      "python",
      "--out",
      "ws",
    ]);
    expect(opened.code).toBe(0);
    const root = path.join(home, "ws");
    expect(opened.json).toMatchObject({
      root,
      workspace: {
        problemId: problem.id,
        context: { type: "practice" },
        language: "python",
        sourceFile: "main.py",
        url,
      },
    });
    await expect(readFile(path.join(root, "samples", "1.in"), "utf8")).resolves.toBe("1 2");
    await writeFile(path.join(root, "main.py"), "print(sum(map(int, input().split())))\n");

    const submitted = await nojv(student.token, ["submit", "--no-wait"], root);
    expect(submitted.code).toBe(0);
    const submissionId = (submitted.json.submission as { submissionId: string }).submissionId;
    expect(submitted.json.result).toBeNull();
    await expect(
      testPrisma.submission.findUniqueOrThrow({ where: { id: submissionId } }),
    ).resolves.toMatchObject({
      userId: student.user.id,
      problemId: problem.id,
      language: "python",
    });

    const status = await nojv(student.token, ["status"], root);
    expect(status.code).toBe(0);
    expect(status.json).toMatchObject({ problemId: problem.id, attempts: 1, bestScore: null });

    const again = await nojv(student.token, ["submit", "--no-wait"], root);
    expect(again.code).toBe(4);
    expect(again.json).toMatchObject({
      error: { status: 429, code: "submit_cooldown", retryAfterSec: expect.any(Number) },
    });
  });

  it("previews a staff mutation without --yes and applies it with --yes", async () => {
    const teacher = await signIn("teacher");
    const student = await signIn();
    const created = await nojv(teacher.token, [
      "courses",
      "create",
      "--title",
      "Data Structures",
      "--description",
      "Lists and trees.",
      "--year",
      "115",
      "--semester",
      "1",
    ]);
    expect(created.code).toBe(0);
    const courseId = String(created.json.id);
    const added = await nojv(teacher.token, [
      "courses",
      "members",
      "add",
      courseId,
      student.user.username ?? "",
    ]);
    expect(added.json).toMatchObject({ added: 1 });

    const remove = ["courses", "members", "remove", courseId, student.user.username ?? ""];
    const forbidden = await nojv(student.token, [...remove, "--yes"]);
    expect(forbidden.code).toBe(3);
    expect(forbidden.json).toMatchObject({ error: { status: 403 } });

    const preview = await nojv(teacher.token, remove);
    expect(preview.code).toBe(0);
    expect(preview.json).toMatchObject({
      removed: false,
      dryRun: true,
      member: { username: student.user.username, role: "student" },
    });
    const listed = async () =>
      (
        (await nojv(teacher.token, ["courses", "members", "list", courseId])).json.items as {
          username: string | null;
        }[]
      ).map((m) => m.username);
    await expect(listed()).resolves.toContain(student.user.username);

    const applied = await nojv(teacher.token, [...remove, "--yes"]);
    expect(applied.code).toBe(0);
    expect(applied.json).toMatchObject({ removed: true });
    expect(applied.json).not.toHaveProperty("dryRun");
    await expect(listed()).resolves.not.toContain(student.user.username);
  });

  it("exits 2 on invalid input and 3 without a valid credential", async () => {
    const teacher = await signIn("teacher");

    const missing = await nojv(teacher.token, [
      "courses",
      "create",
      "--title",
      "No description",
    ]);
    expect(missing.code).toBe(2);
    expect(missing.json).toEqual({
      error: { code: "invalid_usage", message: "Missing --description." },
    });

    const extra = await nojv(teacher.token, ["courses", "show", "a", "b"]);
    expect(extra.code).toBe(2);
    expect(extra.json).toMatchObject({ error: { code: "invalid_usage" } });

    const outside = await nojv(teacher.token, ["status"]);
    expect(outside.code).toBe(2);
    expect(outside.json).toMatchObject({ error: { code: "no_workspace" } });

    const anonymous = await nojv(null, ["courses", "list"]);
    expect(anonymous.code).toBe(3);
    expect(anonymous.json).toMatchObject({ error: { code: "unauthenticated" } });

    const unknown = await nojv("nojv_live_abcdefgh.abcdefghijklmnopqrstuvwxyz012345", [
      "courses",
      "list",
    ]);
    expect(unknown.code).toBe(3);
    expect(unknown.json).toMatchObject({ error: { status: 401 } });

    const notFound = await nojv(teacher.token, ["problems", "show", "missing-problem"]);
    expect(notFound.code).toBe(1);
    expect(notFound.json).toMatchObject({ error: { status: 404, code: "not_found" } });
    expect(existsSync(path.join(home, "config", "credentials.json"))).toBe(false);
  });
});
