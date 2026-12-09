# API Contract Foundation Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Serve three existing token routes from an oRPC contract, with one error format, and generate the token allowlist and their OpenAPI entries from that contract, without changing any URL or success response.

**Architecture:** A contract in `@nojv/core` declares method, path, input, output and token scope. `apps/web/src/routes/api/[...rest]/+server.ts` mounts oRPC's `OpenAPIHandler`; SvelteKit matches specific routes first, so untouched routes keep working. `acl.ts` and the public OpenAPI document read the contract instead of hand-written lists.

**Tech Stack:** oRPC 1.17.3 (`@orpc/contract`, `@orpc/server`, `@orpc/openapi`, `@orpc/zod`), Zod 4, SvelteKit, Vitest.

**On hold:** the owner widened the scope on 2026-12-09 (move the submission list, use correct status codes and typed errors now, then migrate every `/api` route) and wants the Node 26 upgrade to land first. Rewrite the "Scope changes against the spec" section and Tasks 2, 5 and 6 for that scope before executing. Tasks 1, 3, 4 and 7 and the spike facts stand.

**Spec:** [2026-12-09-cli-and-api-contract.md](../specs/2026-12-09-cli-and-api-contract.md). This plan is delivery step 1.

---

## Before you start

- Work in the worktree `/Users/takala/code/NOJV-cli-spec` on branch `docs/cli-api-contract-spec` (rename it to `feat/api-contract-foundation` before pushing).
- Read `AGENTS.md`, `apps/web/AGENTS.md`, `packages/AGENTS.md`, `packages/application/AGENTS.md`, `tests/AGENTS.md`, `docs/AGENTS.md`, and decisions ENG-05 and SEC-07.
- Use Node 24.22.1 (`.nvmrc`). `pnpm install` fails on Node 26 until wasm-oj/forge#112 is released.
- Do not add code comments. Do not use lint or type suppressions.
- First run: `pnpm install && pnpm db:generate && pnpm build --filter="./packages/*"`.

## Scope changes against the spec

Three points differ from the spec's step 1. Task 9 writes them back into the spec.

1. **`GET /api/submissions` stays a plain route.** It serves three response shapes chosen by query parameters (workspace, context, history) and has no Zod output schema. It moves in delivery step 2 with a designed contract.
2. **Submit rejections keep their status codes and the message-matching mapper.** The mapper moves to the API layer unchanged. Typed domain errors come with delivery step 2.
3. **Token use during an exam is already limited.** `verifyApiTokenForRoute` rejects every token request while the owner has an active page-locked exam session (`packages/application/src/api-token/lifecycle.ts:258`).

## Facts verified in a spike (oRPC 1.17.3, Zod 4)

- `oc.$meta({}).meta({...}).route({ method, path, successStatus }).errors({...}).input().output()` builds a contract procedure. Its metadata is at `procedure["~orpc"].meta` and `procedure["~orpc"].route`.
- `implement(contract).$context<T>()` gives a builder; `os.router({...})` builds the router.
- `new OpenAPIHandler(router, { customErrorResponseBodyEncoder })` from `@orpc/openapi/fetch`. `handler.handle(request, { prefix: "/api", context })` returns `{ matched, response }`; `matched` is `false` for unknown paths.
- Input validation failure is `400` with `data.issues`. Output validation failure and unknown thrown errors are `500` with a generic message.
- Error responses are sent as `application/json`; 1.x has no option for the media type, so the route sets it.
- `new OpenAPIGenerator({ schemaConverters: [new ZodToJsonSchemaConverter()] })` with `ZodToJsonSchemaConverter` from `@orpc/zod/zod4`. The generated error schemas describe oRPC's native body, so they are replaced with the problem-details schema.

---

### Task 1: Add oRPC dependencies

**Files:**

- Modify: `pnpm-workspace.yaml` (catalog)
- Modify: `packages/core/package.json`, `apps/web/package.json`

**Step 1:** Add to the catalog in `pnpm-workspace.yaml`, keeping alphabetical order:

```yaml
"@orpc/contract": 1.17.3
"@orpc/openapi": 1.17.3
"@orpc/server": 1.17.3
"@orpc/zod": 1.17.3
```

**Step 2:** Add `"@orpc/contract": "catalog:"` to `packages/core/package.json` dependencies. Add `@orpc/contract`, `@orpc/openapi`, `@orpc/server` and `@orpc/zod` as `"catalog:"` to `apps/web/package.json` dependencies.

**Step 3:** Run `pnpm install`. Expected: lockfile gains only `@orpc/*` and their dependencies. If `git diff --stat pnpm-lock.yaml` shows unrelated packages re-resolved, revert and add the entries by a targeted `pnpm install --filter @nojv/core --filter @nojv/web`.

**Step 4:** Run `pnpm audit --prod` and `pnpm --filter @nojv/core typecheck`. Expected: no new advisories; typecheck passes.

**Step 5:** Commit: `Add oRPC dependencies`.

---

### Task 2: Declare the contract in `@nojv/core`

**Files:**

- Create: `packages/core/src/api/contract.ts`
- Modify: `packages/core/src/index.ts` (export)
- Test: `tests/unit/core/api-contract.test.ts`

**Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";

import { apiContract, listContractOperations } from "@nojv/core";

describe("api contract", () => {
  it("lists every operation with method, path and token scope", () => {
    expect(listContractOperations(apiContract)).toEqual([
      {
        key: "submissions.create",
        method: "POST",
        path: "/submissions",
        scope: "submissions:write",
      },
      {
        key: "submissions.get",
        method: "GET",
        path: "/submissions/{id}",
        scope: "submissions:read",
      },
      {
        key: "submissions.getSource",
        method: "GET",
        path: "/submissions/{id}/source",
        scope: "submissions:read",
      },
    ]);
  });
});
```

**Step 2:** Run `pnpm exec vitest run --project unit tests/unit/core/api-contract.test.ts`. Expected: FAIL, `apiContract` is not exported.

**Step 3: Implement**

`packages/core/src/api/contract.ts`:

```ts
import { oc } from "@orpc/contract";
import { z } from "zod";

import {
  submissionDispatchResponseSchema,
  submissionDraftSchema,
  submissionOperationSchema,
} from "../schemas/submission";
import { languageSchema, type ApiTokenScope } from "../types";

export interface ApiOperationMeta {
  scope?: ApiTokenScope;
}

const base = oc.$meta<ApiOperationMeta>({});

const submissionIdInput = z.object({ id: z.string().min(1) });

export const submissionSourceSchema = z.object({
  files: z.array(z.object({ path: z.string(), content: z.string() })),
  language: languageSchema,
});

export const apiContract = {
  submissions: {
    create: base
      .meta({ scope: "submissions:write" })
      .route({
        method: "POST",
        path: "/submissions",
        successStatus: 202,
        operationId: "createSubmission",
        summary: "Create a submission",
        tags: ["Submissions"],
      })
      .input(submissionDraftSchema)
      .output(submissionDispatchResponseSchema),
    get: base
      .meta({ scope: "submissions:read" })
      .route({
        method: "GET",
        path: "/submissions/{id}",
        operationId: "getSubmission",
        summary: "Get submission status",
        tags: ["Submissions"],
      })
      .input(submissionIdInput)
      .output(submissionOperationSchema),
    getSource: base
      .meta({ scope: "submissions:read" })
      .route({
        method: "GET",
        path: "/submissions/{id}/source",
        operationId: "getSubmissionSource",
        summary: "Get submission source",
        tags: ["Submissions"],
      })
      .input(submissionIdInput)
      .output(submissionSourceSchema),
  },
};

export interface ContractOperation {
  key: string;
  method: string;
  path: string;
  scope: ApiTokenScope | null;
}

interface ProcedureLike {
  "~orpc": { meta: ApiOperationMeta; route: { method?: string; path?: string } };
}

function isProcedure(value: unknown): value is ProcedureLike {
  return typeof value === "object" && value !== null && "~orpc" in value;
}

export function listContractOperations(node: unknown, prefix = ""): ContractOperation[] {
  if (isProcedure(node)) {
    const { meta, route } = node["~orpc"];
    if (!route.method || !route.path) throw new Error(`Contract ${prefix} lacks a route.`);
    return [{ key: prefix, method: route.method, path: route.path, scope: meta.scope ?? null }];
  }
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node)
    .flatMap(([name, child]) =>
      listContractOperations(child, prefix ? `${prefix}.${name}` : name),
    )
    .sort((a, b) => a.key.localeCompare(b.key));
}
```

Before keeping `submissionSourceSchema`, open `getSubmissionSources` in `packages/application/src/submission/` and make the `files` item match its return type exactly; adjust field names if they differ.

Export from `packages/core/src/index.ts`: `export * from "./api/contract";`

**Step 4:** Run the test. Expected: PASS. Run `pnpm --filter @nojv/core build && pnpm --filter @nojv/core typecheck`. Expected: pass.

**Step 5:** Run `pnpm --filter @nojv/worker build` and confirm the worker bundle does not grow by more than a few KB (`ls -l apps/worker/dist`). If it does, move the export to a `@nojv/core/api` subpath export instead of the root index and update the imports in this plan.

**Step 6:** Commit: `Declare the public API contract for submission operations`.

---

### Task 3: Derive the token allowlist from the contract

**Files:**

- Modify: `packages/application/src/api-token/acl.ts:19-40` (remove the three hand-written rules, add derived ones)
- Test: `tests/unit/application/api-token-acl.test.ts`

**Step 1: Add a failing test** to the existing file:

```ts
it("allows every contract operation that declares a scope", () => {
  for (const op of listContractOperations(apiContract)) {
    if (!op.scope) continue;
    const pathname = `/api${op.path.replace(/\{[^}]+\}/g, "abc")}`;
    expect(findApiTokenRouteRule(op.method, pathname)?.requiredScope).toBe(op.scope);
  }
});

it("keeps one rule per method and path", () => {
  const keys = listApiTokenRouteRules().map((rule) => `${rule.method} ${rule.path}`);
  expect(new Set(keys).size).toBe(keys.length);
});
```

**Step 2:** Run `pnpm exec vitest run --project unit tests/unit/application/api-token-acl.test.ts`. Expected: the second test FAILS after Step 3's derived rules are added without removing the hand-written ones; do Step 3 fully, then both pass. Run it once now to confirm the first test passes against the old list and the file compiles.

**Step 3: Implement.** In `acl.ts`, delete the hand-written rules for `POST /api/submissions`, `GET /api/submissions/{id}` and `GET /api/submissions/{id}/source`. Keep the rule for `GET /api/submissions` and the others. Rename the remaining literal to `LEGACY_TOKEN_ROUTE_RULES` and add:

```ts
import { apiContract, listContractOperations } from "@nojv/core";

const CONTRACT_TOKEN_ROUTE_RULES: ApiTokenRouteRule[] = listContractOperations(apiContract)
  .filter((op) => op.scope !== null)
  .map((op) => ({
    method: op.method,
    path: `/api${op.path}`,
    visibility: "public",
    requiredScope: op.scope,
  }));

const TOKEN_ROUTE_RULES: ApiTokenRouteRule[] = [
  ...CONTRACT_TOKEN_ROUTE_RULES,
  ...LEGACY_TOKEN_ROUTE_RULES,
];
```

**Step 4:** Run `pnpm exec vitest run --project unit tests/unit/application/ tests/unit/openapi-contract.test.ts`. Expected: PASS. Existing ACL and lifecycle tests are the regression check.

**Step 5:** Commit: `Derive token route rules from the API contract`.

---

### Task 4: Problem-details error body

**Files:**

- Create: `apps/web/src/lib/server/api/problem-details.ts`
- Test: `tests/unit/web/api-problem-details.test.ts`

The body is RFC 9457 plus the fields existing clients read: `message` (the web UI and current token clients), `code`, `requestId`, and the members of `data` (for example `retryAfterSec`, `issues`).

**Step 1: Write the failing test**

```ts
import { ORPCError } from "@orpc/server";
import { describe, expect, it } from "vitest";

import { toProblemDetails } from "../../../apps/web/src/lib/server/api/problem-details";

describe("toProblemDetails", () => {
  it("maps an oRPC error to problem details with a lower-case code", () => {
    const error = new ORPCError("NOT_FOUND", { status: 404, message: "Submission not found." });
    expect(toProblemDetails(error, "req-1")).toEqual({
      type: "about:blank",
      title: "Not Found",
      status: 404,
      detail: "Submission not found.",
      code: "not_found",
      message: "Submission not found.",
      requestId: "req-1",
    });
  });

  it("spreads error data and lets data.code override the code", () => {
    const error = new ORPCError("FORBIDDEN", {
      status: 403,
      message: "Submission cooldown: wait 30 s.",
      data: { code: "submit_cooldown", retryAfterSec: 30 },
    });
    expect(toProblemDetails(error, "req-2")).toMatchObject({
      status: 403,
      code: "submit_cooldown",
      retryAfterSec: 30,
    });
  });
});
```

**Step 2:** Run `pnpm exec vitest run --project unit tests/unit/web/api-problem-details.test.ts`. Expected: FAIL, module not found.

**Step 3: Implement**

```ts
import { STATUS_CODES } from "node:http";

import type { ORPCError } from "@orpc/server";

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

export function toProblemDetails(
  error: ORPCError<string, unknown>,
  requestId: string,
): Record<string, unknown> {
  const data =
    typeof error.data === "object" && error.data !== null
      ? (error.data as Record<string, unknown>)
      : {};
  return {
    type: "about:blank",
    title: STATUS_CODES[error.status] ?? "Error",
    status: error.status,
    detail: error.message,
    code: error.code.toLowerCase(),
    message: error.message,
    requestId,
    ...data,
  };
}
```

**Step 4:** Run the test. Expected: PASS.

**Step 5:** Commit: `Add problem-details encoding for contract errors`.

---

### Task 5: Implement the router

**Files:**

- Create: `apps/web/src/lib/server/api/router.ts`
- Create: `apps/web/src/lib/server/api/submission-rejection.ts` (the `submitRejectionBody` function moved verbatim from `apps/web/src/routes/api/submissions/+server.ts:90-106`)
- Test: covered by Task 6's integration tests

**Step 1:** Move `submitRejectionBody` into `submission-rejection.ts` and export it. Do not change its body.

**Step 2:** Write `router.ts`:

```ts
import { HttpError, submissionDomain } from "@nojv/application";
import { apiContract } from "@nojv/core";
import { implement, ORPCError } from "@orpc/server";
import type { RequestEvent } from "@sveltejs/kit";

import { requireApiAuth } from "#lib/server/auth.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";

import { submitRejectionBody } from "./submission-rejection";

export interface ApiContext {
  event: RequestEvent;
}

const os = implement(apiContract).$context<ApiContext>();

const createSubmission = os.submissions.create.handler(async ({ input, context }) => {
  const actor = requireApiAuth(context.event);
  try {
    const submission = await submissionDomain.submitAndDispatch(
      input,
      actor,
      getClientIp(context.event),
    );
    return {
      cooldownSec: submission.cooldownSec,
      submittedAt: submission.createdAt.toISOString(),
      pollUrl: `/api/submissions/${submission.id}`,
      status: submission.status,
      submissionId: submission.id,
    };
  } catch (err) {
    if (err instanceof HttpError && err.status >= 400 && err.status < 500) {
      throw new ORPCError("SUBMIT_REJECTED", {
        status: err.status,
        message: err.message,
        data: submitRejectionBody(err),
      });
    }
    throw err;
  }
});

const getSubmission = os.submissions.get.handler(({ input, context }) =>
  submissionDomain.getSubmissionOperation(requireApiAuth(context.event), input.id, true),
);

const getSubmissionSource = os.submissions.getSource.handler(async ({ input, context }) => {
  const submission = await submissionDomain.getSubmissionForActor(
    requireApiAuth(context.event),
    input.id,
  );
  const files = await submissionDomain.getSubmissionSources(submission.id);
  return { files, language: submission.language };
});

export const apiRouter = os.router({
  submissions: {
    create: createSubmission,
    get: getSubmission,
    getSource: getSubmissionSource,
  },
});
```

**Step 3:** Run `pnpm --filter @nojv/web check`. Expected: pass. If `submission.language` is typed `string`, parse it with `languageSchema` as `listUserSubmissions` does.

**Step 4:** Commit: `Implement submission operations on the contract router`.

---

### Task 6: Mount the handler and remove the old routes

**Files:**

- Create: `apps/web/src/routes/api/[...rest]/+server.ts`
- Modify: `apps/web/src/routes/api/submissions/+server.ts` (delete the `POST` export, `submitRejectionBody` and imports that become unused)
- Delete: `apps/web/src/routes/api/submissions/[id]/+server.ts`, `apps/web/src/routes/api/submissions/[id]/source/+server.ts`
- Modify: `apps/web/src/lib/server/shared/api-handler.ts` (export `resolveRateLimitKey`)
- Modify: integration tests that pass the deleted modules to `callRoute`
- Test: `tests/integration/http/api-contract.test.ts`

**Step 1: Find the tests that call the moved routes.**

Run: `grep -rln "api/submissions/+server\|submissions/\[id\]" tests`. In each, for the three moved operations, change `module` to `await import("../../../apps/web/src/routes/api/[...rest]/+server")` and `params` to `{ rest: "<path after /api/>" }`. Leave `GET /api/submissions` calls on the old module.

**Step 2: Write the failing integration test** `tests/integration/http/api-contract.test.ts`. Model its setup on `tests/integration/http/submission-cooldown.test.ts` (user, problem, `callRoute`). Cases:

1. `POST /api/submissions` with a valid body returns `202` and a body that `submissionDispatchResponseSchema.parse` accepts.
2. A second submit inside the cooldown returns the same status as before this change (`403`), `content-type: application/problem+json`, `code: "submit_cooldown"`, a numeric `retryAfterSec`, a `message`, and a `Retry-After` header equal to `retryAfterSec`.
3. `GET /api/submissions/{id}` returns `200` and a body that `submissionOperationSchema.parse` accepts.
4. `GET /api/submissions/{id}` for another user's submission returns the same status as before this change with `application/problem+json`.
5. `POST /api/submissions` with `{}` returns `400` with `code: "bad_request"` and an `issues` array.
6. `GET /api/does-not-exist` returns `404` with `application/problem+json` and `code: "not_found"`.
7. A bearer token with only `submissions:read` gets `403` on `POST /api/submissions`; with `submissions:write` it gets `202`. Model token creation on `tests/unit/application/api-token-lifecycle.test.ts` or an existing integration test that sets `authorization`.

**Step 3:** Run with the isolated database described in `docs/runbooks/testing.md`: `pnpm exec vitest run --project integration tests/integration/http/api-contract.test.ts`. Expected: FAIL, the catch-all module does not exist.

**Step 4: Implement** `apps/web/src/routes/api/[...rest]/+server.ts`:

```ts
import { HttpError } from "@nojv/application";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { ORPCError, onError } from "@orpc/server";
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { ZodError } from "zod";

import type { RequestHandler } from "./$types";

import { PROBLEM_CONTENT_TYPE, toProblemDetails } from "#lib/server/api/problem-details.js";
import { apiRouter } from "#lib/server/api/router.js";
import { resolveRateLimitKey } from "#lib/server/shared/api-handler.js";
import { classifyRequestError } from "#lib/server/shared/handle-action-error.js";
import { apiRateLimiter, writeApiRateLimiter } from "#lib/server/shared/rate-limiter.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function problemResponse(error: ORPCError<string, unknown>, requestId: string): Response {
  const body = toProblemDetails(error, requestId);
  const headers = new Headers({ "content-type": PROBLEM_CONTENT_TYPE });
  if (typeof body.retryAfterSec === "number") {
    headers.set("retry-after", String(body.retryAfterSec));
  }
  return new Response(JSON.stringify(body), { status: error.status, headers });
}

const handle: RequestHandler = async (event) => {
  const requestId = event.locals.requestId;
  const limiter = SAFE_METHODS.has(event.request.method) ? apiRateLimiter : writeApiRateLimiter;
  const rateLimit = await limiter.consume(resolveRateLimitKey(event));
  if (rateLimit === "limited") {
    return problemResponse(
      new ORPCError("TOO_MANY_REQUESTS", { status: 429, message: "Too many requests" }),
      requestId,
    );
  }
  if (rateLimit === "unavailable") {
    return problemResponse(
      new ORPCError("SERVICE_UNAVAILABLE", {
        status: 503,
        message: "Rate limiter unavailable",
      }),
      requestId,
    );
  }

  const handler = new OpenAPIHandler(apiRouter, {
    customErrorResponseBodyEncoder: (error) => toProblemDetails(error, requestId),
    interceptors: [
      onError((error) => {
        if (error instanceof ORPCError || isRedirect(error)) return;
        if (error instanceof HttpError || isHttpError(error) || error instanceof ZodError) {
          const classified = classifyRequestError(error, event);
          throw new ORPCError(classified.status === 404 ? "NOT_FOUND" : "REQUEST_FAILED", {
            status: classified.status,
            message: classified.message,
          });
        }
      }),
    ],
  });

  const result = await handler.handle(event.request, { prefix: "/api", context: { event } });
  if (!result.matched) {
    return problemResponse(
      new ORPCError("NOT_FOUND", { status: 404, message: "Not found." }),
      requestId,
    );
  }
  if (result.response.status < 400) return result.response;

  const headers = new Headers(result.response.headers);
  headers.set("content-type", PROBLEM_CONTENT_TYPE);
  const body = await result.response.text();
  try {
    const retry = (JSON.parse(body) as { retryAfterSec?: unknown }).retryAfterSec;
    if (typeof retry === "number") headers.set("retry-after", String(retry));
  } catch {
    return new Response(body, { status: result.response.status, headers });
  }
  return new Response(body, { status: result.response.status, headers });
};

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
```

Things to settle while implementing, each proven by the integration test:

- Build the `OpenAPIHandler` once at module scope if `requestId` can reach the encoder another way (for example by putting `requestId` on the oRPC context and reading it in an interceptor). Prefer module scope; the per-request construction above is the fallback.
- Give each status a precise oRPC code in the interceptor (`UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `PAYLOAD_TOO_LARGE` 413, `BAD_REQUEST` 400) so `code` is meaningful; use a lookup table keyed by status.
- Enforce the request body limit before `handler.handle` for `POST /api/submissions`: return `413` when `content-length` exceeds `MAX_SUBMISSION_BODY_BYTES`, as the old route did.
- A redirect thrown by `requireApiAuth` must still propagate as a SvelteKit redirect. Check what `requireApiAuth` throws for an unauthenticated API request and keep that response identical to today.

**Step 5:** Delete the two route files and the `POST` export. Run `grep -rn "submitRejectionBody" apps tests` to confirm one definition remains.

**Step 6:** Run `pnpm exec vitest run --project integration tests/integration/http/`. Expected: PASS, including `submission-cooldown`, `submission-exam-confinement` and `contest-context-submissions`.

**Step 7:** Run `grep -rn "api/submissions" apps/web/src/lib --include="*.ts" --include="*.svelte"` and read each web caller (`submission-service.ts`, the submission tracker). Confirm they read only `message`, `code`, `retryAfterSec` and the success fields, all of which are preserved.

**Step 8:** Commit: `Serve submission operations through the contract handler`.

---

### Task 7: Generate the OpenAPI entries and pin the public document

**Files:**

- Create: `apps/web/src/lib/server/openapi/contract-document.ts`
- Modify: `apps/web/src/lib/server/openapi/base-document.ts` (delete the hand-written `post` under `/api/submissions`, and the `/api/submissions/{id}` and `/api/submissions/{id}/source` path items; keep their prose descriptions by moving each into the contract's `route({ description })`)
- Modify: `apps/web/src/lib/server/openapi/internal-document.ts`, `token-document.ts` (merge contract paths and the `ProblemDetails` schema; both documents are built at module load, so make the merge synchronous or export a cached promise and await it in the two `+server.ts` routes and the tests)
- Modify: `tests/unit/openapi-contract.test.ts`
- Create: `apps/web/openapi.public.json` (written by the test)

**Step 1: Add failing tests** to `tests/unit/openapi-contract.test.ts`:

```ts
it("documents every contract operation with its scope and problem-details errors", async () => {
  const document = await getTokenOpenApiDocument();
  for (const op of listContractOperations(apiContract)) {
    const operation = document.paths[`/api${op.path}`]?.[op.method.toLowerCase()];
    expect(operation, op.key).toBeDefined();
    expect(operation.security).toEqual([{ bearerAuth: [op.scope] }]);
    for (const [status, response] of Object.entries(operation.responses)) {
      if (Number(status) < 400) continue;
      expect(Object.keys(response.content)).toEqual(["application/problem+json"]);
    }
  }
});

it("matches the committed public document", async () => {
  const document = await getTokenOpenApiDocument();
  await expect(`${JSON.stringify(document, null, 2)}\n`).toMatchFileSnapshot(
    "../../apps/web/openapi.public.json",
  );
});
```

Use the security scheme name already defined in `internalOpenApiDocument.components.securitySchemes`. Extend the existing route scan in this file so a contract operation counts as a handler for its path and method; otherwise the "no phantom paths" test fails for the three moved operations.

**Step 2:** Run `pnpm exec vitest run --project unit tests/unit/openapi-contract.test.ts`. Expected: FAIL.

**Step 3: Implement** `contract-document.ts`:

```ts
import { apiContract, listContractOperations } from "@nojv/core";
import { OpenAPIGenerator } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";

const problemDetailsSchema = {
  type: "object",
  required: ["type", "title", "status", "code", "message"],
  properties: {
    type: { type: "string" },
    title: { type: "string" },
    status: { type: "integer" },
    detail: { type: "string" },
    code: { type: "string", description: "Stable machine-readable error code." },
    message: { type: "string" },
    requestId: { type: "string" },
  },
  additionalProperties: true,
};

type Operation = {
  security?: unknown;
  responses: Record<string, { description?: string; content?: Record<string, unknown> }>;
};

export async function buildContractOpenApi(securityScheme: string) {
  const generator = new OpenAPIGenerator({
    schemaConverters: [new ZodToJsonSchemaConverter()],
  });
  const generated = await generator.generate(apiContract, {
    info: { title: "contract", version: "0" },
  });
  const paths: Record<string, Record<string, Operation>> = {};
  for (const op of listContractOperations(apiContract)) {
    const operation = generated.paths?.[op.path]?.[
      op.method.toLowerCase() as "get"
    ] as unknown as Operation;
    for (const [status, response] of Object.entries(operation.responses)) {
      if (Number(status) < 400) continue;
      response.content = {
        "application/problem+json": { schema: { $ref: "#/components/schemas/ProblemDetails" } },
      };
    }
    for (const status of ["400", "401", "403", "404", "429"]) {
      operation.responses[status] ??= {
        description: status,
        content: {
          "application/problem+json": {
            schema: { $ref: "#/components/schemas/ProblemDetails" },
          },
        },
      };
    }
    if (op.scope) operation.security = [{ [securityScheme]: [op.scope] }];
    (paths[`/api${op.path}`] ??= {})[op.method.toLowerCase()] = operation;
  }
  return { paths, schemas: { ProblemDetails: problemDetailsSchema } };
}
```

Merge its `paths` and `schemas` into the internal document, then let `token-document.ts` filter as it does today. Keep the result free of volatile values (no timestamps, no origin) so the snapshot is stable.

**Step 4:** Run `pnpm exec vitest run --project unit tests/unit/openapi-contract.test.ts -u` once to write `apps/web/openapi.public.json`. Read the file: the three operations must show their input and output schemas, scopes and problem-details errors. Run again without `-u`. Expected: PASS.

**Step 5:** Confirm CI fails on drift: Vitest writes new file snapshots only outside CI; with `CI=true`, a mismatch fails. Run `CI=true pnpm exec vitest run --project unit tests/unit/openapi-contract.test.ts` after temporarily editing a summary in the contract. Expected: FAIL. Revert the edit.

**Step 6:** Start the dev server with `preview_start`, open `/docs`, and check that the three operations render with request, response and error schemas. Open `/api/openapi.public.json` and compare with the committed file, ignoring `servers`.

**Step 7:** Commit: `Generate OpenAPI entries from the contract and pin the public document`.

---

### Task 8: Verify end to end

**Step 1:** `pnpm ci:verify`. Expected: pass.

**Step 2:** `pnpm exec vitest run --project component` and `pnpm typecheck:tests`. Expected: pass. Neither is part of `pnpm check`.

**Step 3:** `pnpm exec vitest run --project integration` against an isolated Postgres and Redis. Expected: pass.

**Step 4:** With the dev server running and a seeded user, follow the `verify` skill: submit a solution in the browser workspace and watch it reach a verdict; trigger the cooldown and confirm the countdown message appears. Then create an API token on `/account/api-tokens` and run:

```bash
curl -si -H "Authorization: Bearer $NOJV_TOKEN" http://localhost:5173/api/submissions/<id>
```

Expected: `200` with the submission. With a wrong id: `404`, `content-type: application/problem+json`, `"code":"not_found"`.

**Step 5:** `pnpm lint:helm` is not needed; no chart or env change. Confirm with `git diff --stat origin/main -- infra`.

---

### Task 9: Documentation

**Files:**

- Modify: `docs/decisions/engineering.md` (ENG-05), `docs/decisions/security.md` (SEC-07)
- Modify: `docs/architecture/FRONTEND.md` (lines near 12, 48, 104, 138, 156), `docs/operations/SECURITY.md` (near line 142)
- Modify: `docs/superpowers/specs/2026-12-09-cli-and-api-contract.md`
- Delete: this plan file, in the PR that ships it

**Step 1:** ENG-05: operations in the contract get their OpenAPI entry, token rule and typed client from `@nojv/core`; the public document is committed at `apps/web/openapi.public.json` and CI fails on drift; public operations change additively. Keep `Rejected: a duplicate /api/v1/** endpoint set`. Add `Rejected: hand-written OpenAPI for contract operations`. Add the PR to `Source:`.

**Step 2:** SEC-07: a contract operation accepts tokens only when it declares a scope; other routes keep the hand-written list in `acl.ts`. Update `Code:`.

**Step 3:** `FRONTEND.md`: add the `[...rest]` route to the route table, the contract handler to the wrappers list, and the problem-details format to the API reference paragraph. `SECURITY.md`: mention the committed public document.

**Step 4:** Spec: apply the three scope changes from the top of this plan to "Delivery" and "Exams", and remove the settled oRPC item from "To settle while planning".

**Step 5:** Run `pnpm exec vitest run --project unit tests/unit/docs/`, `pnpm lint:doc-drift` and `pnpm exec prettier --check docs`. Expected: pass.

**Step 6:** Commit: `Document the contract-defined API`. Open the PR with the summary, the test evidence from Task 8 and the three scope changes.
