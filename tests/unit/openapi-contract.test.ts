import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { apiOperations } from "@nojv/core/api";

import {
  buildOpenApiDocument,
  internalOpenApiDocument,
} from "#lib/server/openapi/internal-document.js";
import { baseOpenApiDocument } from "#lib/server/openapi/base-document.js";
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

function documentedOperations(doc: {
  paths: Record<string, Record<string, unknown>>;
}): Set<string> {
  const ops = new Set<string>();
  for (const [apiPath, item] of Object.entries(doc.paths)) {
    for (const method of Object.keys(item)) {
      if (HTTP_METHODS.includes(method.toUpperCase() as (typeof HTTP_METHODS)[number])) {
        ops.add(`${method.toUpperCase()} ${apiPath}`);
      }
    }
  }
  return ops;
}

describe("OpenAPI contract stays in sync with API routes", () => {
  const actual = actualOperations();
  const documented = new Set<string>([
    ...documentedOperations(baseOpenApiDocument),
    ...documentedOperations(internalOpenApiDocument),
  ]);

  it("documents no operation that lacks a real +server.ts handler (no phantom paths)", () => {
    const phantom = [...documented].filter((op) => !actual.has(op)).sort();
    expect(
      phantom,
      `These operations are described in the OpenAPI documents but no +server.ts exports them — a route was renamed, removed, or changed method, and the docs are now stale:\n${phantom.join("\n")}`,
    ).toEqual([]);
  });

  it("sanity: the route scan and the documents both produced operations", () => {
    expect(actual.size).toBeGreaterThan(0);
    expect(documented.size).toBeGreaterThan(0);
  });

  it("documents minimal public liveness and readiness contracts", () => {
    expect(baseOpenApiDocument.paths).toMatchObject({
      "/api/livez": { get: { operationId: "getLiveness" } },
      "/api/readyz": { get: { operationId: "getReadiness" } },
      "/api/release": { get: { operationId: "getReleaseIdentity" } },
    });
    expect(baseOpenApiDocument.components.schemas).toMatchObject({
      LivenessResponse: {
        required: ["alive"],
        properties: { alive: { type: "boolean" } },
      },
      ReadinessResponse: {
        required: ["ready"],
        properties: { ready: { type: "boolean" } },
      },
      ReleaseIdentityResponse: {
        required: ["version", "sourceSha"],
        properties: {
          version: { type: "string" },
          sourceSha: { type: "string" },
        },
      },
    });
  });

  it("serves the merged document with every contract operation", async () => {
    const document = await buildOpenApiDocument("https://nojv.example");
    const ops = documentedOperations(document as Parameters<typeof documentedOperations>[0]);
    for (const op of apiOperations) expect(ops).toContain(`${op.method} ${op.path}`);
    expect(document.paths).toMatchObject({
      "/api/livez": { get: { operationId: "getLiveness" } },
      "/api/openapi.json": { get: { operationId: "getOpenApiDocument" } },
    });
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
