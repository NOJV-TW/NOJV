# `nojv` CLI and a contract-defined public API

**Status:** Design approved by owner, no implementation; starts after the Node 26 upgrade lands · **Date:** 2026-12-09 · **Touches:** ENG-05, SEC-07, SEC-08

## Goal

Let students, teachers and their LLM agents (Claude Code, Codex, Cursor) use NOJV from a shell, without a browser or a browser MCP. The CLI is published to npm as `nojv`.

The CLI needs an API that does not break silently. Today nothing enforces that:

- `apps/web/src/routes/api` holds 67 `+server.ts` files. Inputs are parsed with Zod; responses are not validated.
- The OpenAPI document (`apps/web/src/lib/server/openapi/base-document.ts`) is hand-written.
- `tests/unit/openapi-contract.test.ts` checks that documented paths have handlers. It does not check fields.
- The token allowlist (`packages/application/src/api-token/acl.ts`), the OpenAPI document and the handlers are three separate lists.
- Error bodies are `{ message, issues? }`. `POST /api/submissions` derives machine codes by matching error messages with regular expressions.

So this work has two parts: a contract-defined public API, and the CLI on top of it.

## Owner decisions

| Topic              | Decision                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Audience           | Students and teachers, with LLM agents as the main driver                                                                                                                                                    |
| Login              | Browser authorization and pasted API token, modelled on `hf auth login`                                                                                                                                      |
| Exams              | Bearer tokens never submit to an exam                                                                                                                                                                        |
| Assignments        | No per-assignment switch to disable token submission; students can paste code into the web page anyway                                                                                                       |
| Teacher features   | First release: problem bundle sync, local problem check, grade export, rejudge. Other management actions stay web-only until someone asks                                                                    |
| Contract framework | oRPC, contract-first                                                                                                                                                                                         |
| Migration scope    | Every `/api` route moves into the contract, including the routes only the web UI calls. Status codes and error codes follow the API design rules everywhere; nothing is kept in its old form for convenience |
| Versioning         | No `/api/v1` prefix (consistent with ENG-05). Compatibility is kept by additive-only changes                                                                                                                 |
| Forking WASM-OJ    | Not done. Local judging depends on `@wasm-oj/*` as published                                                                                                                                                 |

## Non-goals

- Rewriting web form actions as JSON APIs. The web UI keeps its form actions.
- Token access to step-up-gated or destructive management actions (member management, exam passwords, score overrides, course deletion, publishing).
- An MCP server. It can be added later on the same token API.
- Token refresh. Tokens keep the 30/90/365-day expiry of SEC-07; the user logs in again after expiry.

## API design rules

These rules apply to every operation in the contract. They follow RFC 9110 (HTTP semantics), RFC 9457 (problem details), RFC 6750 (bearer tokens) and RFC 8628 (device authorization).

1. **Resources are plural nouns.** Nesting expresses ownership only: `/api/courses/{courseId}/grades`. An action that has no resource is a `POST` to a collection that records it (`POST /api/rejudges`), not a verb on another resource.
2. **Methods keep their HTTP meaning.** `GET` is safe. `PUT` and `DELETE` are idempotent. `POST` that creates returns `201` with `Location`. Work that finishes later returns `202` with `Location` pointing at a status resource. `DELETE` returns `204`.
3. **One error format.** Errors are `application/problem+json` with `type`, `title`, `status`, `detail` and a stable machine `code` such as `submit_cooldown` or `exam_token_forbidden`. Validation errors add `errors[]`, each with a JSON pointer and a message. Clients branch on `code`, never on text. Handlers raise typed errors; no handler matches error messages.
4. **Standard headers carry standard facts.** Rate limits and cooldowns return `429` with `Retry-After`. Missing or invalid credentials return `401` with `WWW-Authenticate: Bearer`. A token without the required scope returns `403` with code `insufficient_scope`.
5. **One list shape.** Lists take `limit` and `cursor` and return `{ items, nextCursor }`. `GET /api/submissions` serves three shapes today (workspace, context, history); it is split into operations with one shape each, and the web callers move with it.
6. **Filters are query parameters named after the field.** A context is named by its own id (`assignmentId`, `contestId`), as `rejudgeBatchSchema` does.
7. **Consistent values.** Field names are camelCase. Times are RFC 3339 in UTC. Ids are opaque strings. A single resource is returned bare, with no `{ success, data }` wrapper. The device-flow endpoints use the snake_case names that RFC 8628 defines; that is the only exception.
8. **Binary content is typed.** A problem bundle is `application/zip` with `Content-Disposition`.
9. **Every operation is documented from the contract.** Each has a stable `operationId` (the contract key), a summary, the required scope and its error codes.

## Architecture

### Contract

A contract in `@nojv/core` declares each public operation: method, path, input schema, output schema, error codes, required token scope. It contains no implementation.

`apps/web/src/routes/api/[...rest]/+server.ts` mounts the oRPC `OpenAPIHandler`. SvelteKit matches specific routes first, so the existing `+server.ts` files are unaffected. An existing route moves into the contract by deleting its `+server.ts` and declaring the same path; the URL does not change and web callers need no edit.

Each handler is a thin call into the `@nojv/application` function that the page loaders already use. It holds no business logic.

Three things are generated from the contract and stop being hand-maintained:

- the public token allowlist in `acl.ts` (SEC-07 keeps its rule: an operation accepts tokens only when the contract says so);
- `/api/openapi.public.json`, rendered by Scalar at `/docs`;
- the typed client used by the CLI.

Request authentication, the bearer IP rate limit, CSRF exemption for token routes and owner-role checks stay in `hooks.server.ts` as today.

oRPC 1.x (stable) is used. 2.0 is in beta as of 2026-12-05.

### Compatibility without a version prefix

- Allowed: a new operation, a new optional input field, a new output field, a new error code on a new operation.
- Not allowed on an existing operation: removing or renaming a field, changing its meaning, making an input required, adding an enum value the client must handle to proceed.
- A breaking change is a new path. The old one is marked deprecated and stays until supported CLI versions no longer call it.
- The generated `openapi.public.json` is committed. CI fails when the generated document differs from the committed one, so every contract change appears as a diff in review.
- Output is validated against the contract in tests, so a handler cannot drift from its declared shape.
- The CLI sends `X-NOJV-CLI-Version`. A request from a version below the supported minimum gets `426` with code `upgrade_required` and the minimum version.

### Operations in the first contract

| Operation                                   | Method and path                                                                  | Scope                             | Today                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------- |
| Current user                                | `GET /api/me`                                                                    | `profile:read`                    | New                                                               |
| List problems                               | `GET /api/problems`                                                              | `problems:read`                   | Moves into contract                                               |
| Problem detail (statement, samples, limits) | `GET /api/problems/{id}`                                                         | `problems:read`                   | New; only a page loader exists                                    |
| My courses                                  | `GET /api/courses`                                                               | `assignments:read`                | New                                                               |
| Course detail (activities and deadlines)    | `GET /api/courses/{id}`                                                          | `assignments:read`                | New                                                               |
| Submit                                      | `POST /api/submissions`                                                          | `submissions:write`               | Moves into contract                                               |
| List, show, source                          | `GET /api/submissions`, `/{id}`, `/{id}/source`                                  | `submissions:read`                | Moves into contract                                               |
| Export and import a problem bundle          | `GET`, `POST /api/problems/{id}/bundle`                                          | `problems:read`, `problems:write` | Moves into contract; import updates the draft and never publishes |
| Course grades                               | `GET /api/courses/{id}/grades`                                                   | `grades:read`                     | New                                                               |
| Start, show, cancel a rejudge               | `POST /api/rejudges`, `GET /api/rejudges/{id}`, `POST /api/rejudges/{id}/cancel` | `rejudges:write`                  | Moves into contract                                               |

New scopes: `problems:write`, `grades:read`, `rejudges:write`. Object access is still decided by the domain checks (`assertProblemEditAccess` and the like).

The scoreboard, notification and admin health token routes keep their current handlers in the first release.

### Cleanups made on the way

- **Grades.** The CSV is built in the browser today (`courses/[courseId]/grades/+page.svelte`). The grade table becomes an API response, and the CSV builder moves to `@nojv/core` so the page and the CLI emit the same file.
- **Rejudge.** `POST /api/submissions/{id}/rejudge` and `POST /api/rejudges` both call `dispatchRejudge`. They merge into `POST /api/rejudges`, which accepts either `{ submissionId }` or the batch filter and returns `202` with `Location`. The single-submission route is removed and the web caller updated.
- **Submit rejections.** The regular-expression mapping in `POST /api/submissions` is replaced by typed errors raised in the domain.

Routes that stay internal: `submissions/status`, `submissions/pending`, the per-file checker, interactor and test-case routes (the CLI uses the bundle), posts, comments, reports, feedback, plagiarism, exam IP violations, uploads and avatars.

### Exams

`submitAndDispatch` rejects an exam submission from a token-authenticated actor with `403` and code `exam_token_forbidden`. Token reads never return content that is visible only inside an exam: problem detail applies the same visibility as outside the exam, and course detail lists an exam's times without its problems.

### Login

`nojv auth login` offers two methods.

**Browser authorization** follows RFC 8628:

1. The CLI calls `POST /api/oauth/device/code` with the requested scopes and a device name. The response has `device_code`, `user_code`, `verification_uri`, `verification_uri_complete`, `expires_in` and `interval`.
2. The CLI prints the URL and the code, opens the browser when a TTY is present, and polls `POST /api/oauth/token` with `grant_type=urn:ietf:params:oauth:grant-type:device_code`. Pending states are the RFC errors `authorization_pending`, `slow_down`, `expired_token` and `access_denied`.
3. The `/device` page requires a signed-in session and a fresh step-up, shows the device name and scopes, and lets the user pick the expiry and approve or deny. Approval mints an ordinary API token that appears on `/account/api-tokens` and can be revoked there.

Pending requests live in Redis for ten minutes with the device code stored hashed. User codes use the unambiguous alphabet of the exam passwords. Code entry is rate-limited. A temporary exam-password session cannot approve, as SEC-08 already rules for token management. SEC-08 changes from "token management needs step-up on `/account/api-tokens`" to "minting a token needs step-up, on that page or on `/device`".

**Pasted token** stores a token the user created on `/account/api-tokens`.

`NOJV_TOKEN` overrides stored credentials. `NOJV_URL` selects the server and defaults to `https://nojv.tw`. Credentials are stored per profile in `~/.config/nojv/credentials.json` with mode `0600`; `nojv auth list`, `switch`, `logout` and `whoami` manage them.

## CLI

The package lives in `packages/cli`, is bundled with its workspace dependencies (the `@nojv/core` contract is private) and is published as `nojv`. Argument parsing uses `node:util` `parseArgs`.

| Command                                                                | Purpose                                         |
| ---------------------------------------------------------------------- | ----------------------------------------------- |
| `nojv auth login`, `logout`, `list`, `switch`, `whoami`                | Credentials                                     |
| `nojv problems list`, `nojv problem show <id>`                         | Read problems                                   |
| `nojv courses list`, `nojv course show <id>`                           | Read courses, activities and deadlines          |
| `nojv submit <problem> <file> [--assignment\|--contest <id>] [--wait]` | Submit; `--wait` returns the verdict            |
| `nojv submissions list`, `nojv submission show <id> [--source]`        | Read submissions                                |
| `nojv problem pull <id> [dir]`, `nojv problem push [dir]`              | Sync a problem bundle with a local directory    |
| `nojv grades export <course> [--csv]`                                  | Course grades                                   |
| `nojv rejudge <problem\|submission>`, `nojv rejudge status <id>`       | Rejudge                                         |
| `nojv test <problem> <file>`, `nojv problem check [dir]`               | Run samples, or the reference solution, locally |

Rules for every command, chosen for agents:

- `--json` prints one JSON document on stdout. Human text goes to stderr.
- No command needs a prompt. Without a TTY, `auth login` prints the URL and code and polls.
- Exit codes: `0` success, `1` error, `2` invalid input, `3` unauthenticated or forbidden, `4` rate-limited or cooling down.
- Errors print the problem-details body, so an agent sees `code` and `Retry-After`.
- The package ships a `SKILL.md` describing the read, test, submit and inspect loop.

## Documentation updated by the shipping PRs

- `/docs` (Scalar) renders the generated public document; `/docs/internal` keeps the curated internal one.
- `docs/decisions/engineering.md` ENG-05: the public document is generated from the contract and carries the compatibility rules above. `Rejected:` keeps the `/api/v1` prefix.
- `docs/decisions/security.md` SEC-07 (allowlist generated from the contract, new scopes, exam rule) and SEC-08 (device authorization).
- `docs/architecture/FRONTEND.md` (route table, request pipeline, API reference), `docs/operations/SECURITY.md`, `docs/operations/THREAT_MODEL.md` (stolen CLI credentials, device-code phishing), `docs/architecture/REDIS.md` (device-flow keys).
- `packages/cli/README.md` and a feature spec under `docs/features/`.

## Testing

- Unit: contract-derived allowlist equals the declared scopes; the generated OpenAPI document equals the committed one; the CSV builder.
- Integration (`tests/integration/http`): each contract operation with a token, covering scope, owner role, object access and output validation; exam submission by token is refused; the device flow including expiry, denial, `slow_down` and the exam-password session.
- CLI: commands run against the integration server with `--json`, asserting output and exit codes.

## Delivery

Each step is one PR and ships on its own.

1. **Contract foundation.** oRPC mount, problem-details errors, typed domain errors with correct status codes (a cooldown is `429` with `Retry-After`), generated allowlist and OpenAPI document, committed-document check, all ten token routes moved, web callers updated, docs.
   Then the remaining `/api` routes move group by group (problems, rejudges and grading, posts and comments, clarifications, notifications, exams, uploads and storage, account), one PR per group, until no hand-written `+server.ts` handler or hand-written OpenAPI path remains.
2. **Read operations and the CLI.** `me`, problems, courses, the exam token rule, `nojv` with pasted-token login and the student commands, `SKILL.md`, npm publishing.
3. **Browser authorization.** Device flow and `/device`.
4. **Author and teacher operations.** Bundle, grades, rejudge and the three new scopes.
5. **Local judging.** `nojv test` and `nojv problem check`.

## To settle while planning

- oRPC 1.x support for a custom error body encoder. The documentation checked on 2026-12-09 describes `errorResponseContentType` and `errorResponseBodyEncoder` for the current line; confirm against the pinned version, or map errors in an interceptor.
- How `OpenAPIHandler` serves the zip bundle upload and download, or whether those two stay as plain `+server.ts` routes declared in the contract for documentation only.
- Local judging pulls large `@wasm-oj/toolchain-*` packages. Choose between optional dependencies installed on first use and delegating to an installed `woj`.
- npm: availability of the `nojv` name was checked on 2026-12-09 (unclaimed); publish from GitHub Actions with trusted publishing.
