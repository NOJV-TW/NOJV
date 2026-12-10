import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { apiOperations } from "@nojv/core/api";

import { generateContractDocument } from "#lib/server/api/openapi.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, "../../apps/web/src/routes/api");
const committedContract = path.resolve(__dirname, "../../packages/core/openapi.json");

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

function routeDirToOpenApiPath(dir: string): string {
  const rel = path.relative(apiRoot, dir).split(path.sep).join("/");
  const segments = rel
    .split("/")
    .map((seg) => seg.replace(/^\[\.\.\.(.+)\]$/, "{$1}").replace(/^\[(.+)\]$/, "{$1}"));
  return `/api/${segments.join("/")}`.replace(/\/$/, "");
}

function actualOperations(): Set<string> {
  const ops = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name !== "+server.ts") continue;
      const src = readFileSync(full, "utf8");
      const apiPath = routeDirToOpenApiPath(dir);
      for (const method of HTTP_METHODS) {
        if (new RegExp(`export const ${method}\\b`).test(src)) {
          ops.add(`${method} ${apiPath}`);
        }
      }
    }
  };
  walk(apiRoot);
  return ops;
}

const OUTSIDE_THE_CONTRACT: Record<string, string> = {
  "GET /api/auth/{path}": "better-auth owns its own protocol",
  "POST /api/auth/{path}": "better-auth owns its own protocol",
  "GET /api/livez": "Kubernetes liveness probe",
  "GET /api/readyz": "Kubernetes readiness probe",
  "GET /api/admin/healthz": "operator health probe that answers 503 with a body",
  "GET /api/release": "deploy verification",
  "GET /api/openapi.json": "the generated contract document itself",
  "GET /api/registry/token": "Docker registry token protocol",
  "POST /api/registry/token": "Docker registry token protocol",
  "GET /api/events/stream": "server-sent event stream",
  "GET /api/submissions/export": "streamed archive of unbounded size",
  "GET /api/images/proxy": "image bytes for an <img> tag",
  "GET /api/storage/avatars/{userId}/{filename}": "image bytes for an <img> tag",
  "GET /api/storage/problem-images/{problemId}/{filename}": "image bytes for an <img> tag",
  "GET /api/storage/user-content-images/{userId}/{filename}": "image bytes for an <img> tag",
};

describe("the contract is the API", () => {
  const handwritten = actualOperations();

  it("lists every hand-written /api route with the reason it is not an operation", () => {
    expect([...handwritten].sort()).toEqual(Object.keys(OUTSIDE_THE_CONTRACT).sort());
  });

  it("lets no hand-written route shadow a contract operation", () => {
    const declared = new Set(apiOperations.map((op) => `${op.method} ${op.path}`));
    expect([...handwritten].filter((op) => declared.has(op))).toEqual([]);
  });

  it("documents every operation and says which ones a CLI credential may call", async () => {
    const document = await generateContractDocument();
    for (const op of apiOperations) {
      const operation = document.paths[op.path]?.[op.method.toLowerCase()];
      expect(operation?.["x-cli-credential"], `${op.method} ${op.path}`).toBe(
        op.meta.credentials,
      );
    }
  });

  it("documents anonymous operations as needing no authentication", async () => {
    const document = await generateContractDocument();
    const anonymous = apiOperations.filter((op) => op.meta.anonymous);
    expect(anonymous.length).toBeGreaterThan(0);
    for (const op of anonymous) {
      const operation = document.paths[op.path]?.[op.method.toLowerCase()];
      expect(operation?.security, `${op.method} ${op.path}`).toEqual([{}]);
      expect(operation?.description, `${op.method} ${op.path}`).toBe(
        "No authentication required.",
      );
    }
  });

  it("matches the committed contract document (UPDATE_OPENAPI=1 rewrites it)", async () => {
    const generated = `${JSON.stringify(await generateContractDocument(), null, 2)}\n`;
    if (process.env.UPDATE_OPENAPI === "1") writeFileSync(committedContract, generated);
    expect(
      readFileSync(committedContract, "utf8"),
      "packages/core/openapi.json is stale: run UPDATE_OPENAPI=1 pnpm vitest run tests/unit/openapi-contract.test.ts",
    ).toBe(generated);
  });
});
