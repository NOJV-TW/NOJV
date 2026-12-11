# Engineering practice decisions

Durable decisions for code layering, test strategy, documentation and review practice. Read the relevant entries before planning a change here; a change that contradicts an entry must say so and update or replace the entry in the same PR. Current mechanics live in [Testing Strategy](../runbooks/testing.md).

### ENG-01 Living docs have one purpose each and describe only shipped behavior

**Decided:** 2026-04 · **Source:** [#659](https://github.com/NOJV-TW/NOJV/pull/659), [2026-04-07-documentation-restructure](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-07-documentation-restructure.md)

Each doc owns one topic and other docs link to it instead of repeating it; docs describe what has shipped, in English. `AGENTS.md` is the navigational entrypoint; `SECURITY.md` holds handling rules and `THREAT_MODEL.md` the attack-surface analysis. Auth had been described three times and some docs described aspirations.

- Rejected: a second agent entrypoint file alongside `AGENTS.md` (duplicates navigation); copying complete rules into every scoped guide.
- Rule: nested `AGENTS.md` files supplement ancestor instructions at meaningful responsibility boundaries. Root rules remain cross-cutting; local guides link to the owning README and living documents.
- Rule: [authoring standards](../README.md#authoring-standards) govern all repository Markdown. Brief linked summaries are allowed; complete contracts have one owner.
- References: [GitLab agent documentation guidance](https://docs.gitlab.com/development/documentation/ai-instruction-files-documentation/), [GitLab style guide](https://docs.gitlab.com/development/documentation/styleguide/), [Django document types](https://docs.djangoproject.com/en/5.2/internals/contributing/writing-documentation/), [Python style guide](https://devguide.python.org/documentation/style-guide/).
- Rule: update the owning living doc in the same change as the behavior.
- Rule: do not maintain duplicate complete contracts across docs; use brief linked summaries where they help the reader.
- Code: `AGENTS.md`, `docs/README.md`, `tests/unit/docs/doc-links.test.ts`

### ENG-02 Strict top-down layers with business logic in `@nojv/application`, enforced by lint

**Decided:** 2026-04 · **Source:** [2026-04-02-microservice-architecture-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-02-microservice-architecture-redesign.md), [2026-04-02-architecture-implementation-plan](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-02-architecture-implementation-plan.md), [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md), [2026-06-12-full-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-12-full-audit-remediation.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md), [2026-09-24-codebase-clarity](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-24-codebase-clarity.md)

SvelteKit is the BFF: load functions, actions and Temporal activities call `@nojv/application`, which calls `@nojv/db` repositories (see DAT-01 in data.md); there is no separate API server. Client-safe shared types, schemas and constants live in `@nojv/core`, and `@nojv/temporal` sits behind the orchestration port (see DAT-14 in data.md). ESLint forbids value imports that would break this: web goes through `@nojv/application`, Svelte components may only `import type` from it, `packages/db` must not import application, mailer, temporal, redis or storage, and `@nojv/application` must not import Temporal or `@sveltejs/kit`. Web's named exceptions are `@nojv/db` only in `auth.server.ts` (better-auth Prisma adapter); `@nojv/redis` in `auth.server.ts`, the rate limiter, the SSE hub and the SSE stream routes; `@nojv/temporal` only in `domain-orchestration.ts`; `@nojv/storage` only under `src/lib/server/storage/`. Business logic lives in one place, leaving room for a REST API, sandbox rewrite or domain split later; the layering is right-sized and enforced, so it is not rewritten.

- Rejected: a separate API server now (deferred); copying domain code into the client to dodge the import guard; microservices, CQRS/event sourcing, hexagonal architecture everywhere, merging the worker into web, dropping repositories for raw Prisma; removing the Prisma namespace export from `@nojv/db` (the better-auth adapter needs it).
- Rule: anything taking `RequestEvent` or calling `redirect()` stays in web; extract logic into domain functions with plain parameters.
- Rule: a page load that composes several application reads calls one page view query in the owning domain (`get<Page>PageView`, e.g. `examDomain.getExamPageView`); the load keeps only auth, redirects/`error()`, superforms and web-only serialization.
- Rule: no upward imports and no workspace cycles; `@nojv/core` has no workspace dependency and core → db → application direction is enforced per package. The dependency table in ARCHITECTURE.md and the ESLint configs are the source of truth; do not weaken the guard.
- Rule: add a new exception only by name for a specific file or package pattern in the ESLint config, with the reason in its message; never disable the whole rule.
- Rule: every workspace package has a `lint` script.
- Code: `apps/web/eslint.config.mjs`, `packages/db/eslint.config.mjs`, `packages/application/eslint.config.mjs`, `packages/application/src`, `packages/core/src`

### ENG-03 Config and registration surfaces get executable fitness tests

**Decided:** 2026-06 · **Source:** [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md), [2026-06-11-post-audit-next-phase](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-11-post-audit-next-phase.md)

Every surface that can silently drift is checked by a test derived from its single source of truth: workflow and activity-bundle registration, env↔Helm manifest parity, NetworkPolicy selectors↔pod labels, the worker→runner sandbox config contract, seed tables↔schema models, the route map↔`FRONTEND.md`, and a `prisma migrate diff` zero-drift gate in CI. Three "all green but broken" incidents came from registration and config gaps.

- Rule: a new config or registration surface needs a fitness test in the same change.
- Rule: repository top-level methods and `withTx` methods are intentionally different sets; do not dedupe them into one template.
- Code: `tests/unit/worker/workflow-registration.test.ts`, `tests/unit/infra/env-manifest-parity.test.ts`, `tests/unit/db/seed-tables-complete.test.ts`

### ENG-04 HTTP routes are tested through an in-process SvelteKit harness

**Decided:** 2026-06 · **Source:** [2026-06-11-post-audit-next-phase](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-11-post-audit-next-phase.md)

Route tests import the real `hooks.server.handle` and route handlers, drive them with a hand-built `RequestEvent`, and stub only `$env/*`, `$app/env` and the auth-session seam. The nightly sandbox-isolation workflow runs separately and does not block PRs.

- Rejected: `new Server(manifest)` (no stable public export, breaks on patch releases); a built node adapter on an ephemeral port (heavy, conflicts with the test DB model, duplicates Playwright); avoiding `@temporalio/testing` (reversed — it now backs `tests/integration/temporal/`).
- Code: `tests/integration/http/_harness.ts`, `.github/workflows/nightly-sandbox.yml`

### ENG-05 The HTTP API is one contract; `nojv` is the supported client and direct calls carry no promise

**Decided:** 2026-06, revised 2026-12 · **Source:** [2026-06-03-public-internal-api-docs](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-03-public-internal-api-docs.md), [PR #694](https://github.com/NOJV-TW/NOJV/pull/694)

NOJV makes two different promises. `nojv` is the supported client, released with every system release (ENG-10). The HTTP API under `/api` is documented in full and may be called directly with a CLI credential, but it promises nothing: any release can change a path, field or status code, and whoever calls it maintains their own client. The server cannot tell `nojv` from a program that sends the same headers, so this is a product boundary, not a security control (SEC-07). Every JSON operation is declared contract-first with oRPC 1.x in `@nojv/core/api`: method, path, Zod input and output, and `meta` with `credentials` (a CLI credential is accepted), `anonymous` (no sign-in) and `rateLimit`. `routes/api/[...rest]` mounts oRPC's `OpenAPIHandler`; one middleware reads `meta` to require sign-in, pick the rate limiter and map errors. The same contract generates the credential allowlist, the typed clients inside `nojv` and the web app's browser code, and the single API document, which marks each operation as credential-callable or browser-session only. Clients identify themselves with `X-NOJV-Client: <name>/<version>`; `cli` is held to a minimum version, which replaces URL versioning.

- Rejected: Earlier: a conservative public OpenAPI document and token API page at `/docs` beside a curated internal one (2026-06) — there is one generated document at `/docs/api` and `/docs` is the `nojv` guide. Earlier: a hand-maintained per-route OpenAPI document (2026-06, and until 2026-12 for routes outside the contract) — it drifted and described routes twice.
- Rejected: a duplicate `/api/v1/**` endpoint set or any URL version prefix; a generic `nojv api` command; a compatibility promise on the HTTP API, or a per-operation `public` flag to start one; a JavaScript SDK (first a typed client exported from `nojv`, 2026-12: it exposed every operation under semver, which contradicted this entry, and a task-level SDK is a second product with no users yet); forbidding direct calls (unenforceable, SEC-07); the RFC 8628 snake_case field names on the device-flow endpoints (they use camelCase like every other operation; only the error `code` values follow RFC 8628).
- Rejected: moving the web app's form actions onto the contract client. Pages keep SvelteKit form actions, submitted with `use:enhance` or, when a submit has no form, `submitFormAction`; an operation joins the contract when browser code or `nojv` needs it.
- Rejected: a minified contract (`minifyContractRouter`) for the browser client. `@nojv/core` already ships whole in the app's shared chunk, so it would save nothing until that package tree-shakes.
- Rule: browser code calls contract operations only through the typed client `api` in `apps/web/src/lib/services/api.ts`, which sends `X-Requested-With: fetch` and throws `ApiError` (`status`, `code`, the problem body) on any non-2xx response. A hand-written `fetch` is left only for the routes outside the contract.
- Rule: every JSON operation under `/api` is a contract operation. A hand-written `+server.ts` is allowed only for a protocol the contract cannot express (better-auth, probes, the registry token exchange, server-sent events, unbounded streamed downloads, image bytes); each is listed with its reason in `tests/unit/openapi-contract.test.ts`, which also fails when a route shadows a contract path.
- Rule: every operation follows the API design rules of RFC 9110, 9457 and 6750: plural resource nouns, methods with their HTTP meaning, lists that return `items` (cursor lists take `limit` and `cursor` and return `nextCursor`), camelCase fields, RFC 3339 times, errors as `application/problem+json` with a stable `code` that clients branch on. Hand-written routes use the same error format.
- Rule: access rules that vary by operation live in the contract `meta`, never in a path check inside the middleware.
- Rule: the zip downloads (`problems.testcaseArchive`, `problems.exportBundle`, `problems.advancedScaffold`, i.e. every key of `streamedDownloads` in `router/problems.ts`) stay contract operations, but `handleApiRequest` serves them itself as streamed `attachment` responses after the sign-in and rate-limit check; their oRPC handlers throw. oRPC buffers a file body to set its length, a stream fails the `z.file()` output check, and its file responses are `inline`.
- Rule: sign-in and the rate limit are checked before the request body is read, because oRPC decodes the body before any procedure middleware runs. Problem operations with a raised body limit (`PROBLEM_BODY_LIMITS`) also check edit access first, so only someone who may edit the problem can make the server buffer a large upload.
- Rule: the generated document is committed as `packages/core/openapi.json`; `tests/unit/openapi-contract.test.ts` fails when it drifts (`UPDATE_OPENAPI=1` rewrites it).
- Rule: `MIN_CLIENT_VERSION` is raised to a system version `X.Y.Z` only in a release after the tag `vX.Y.Z`, so `@nojv/cli@X.Y.Z` is on npm before the server requires it (ENG-10).
- Code: `packages/core/src/api/`, `apps/web/src/lib/server/api/`, `apps/web/src/lib/services/api.ts`, `apps/web/src/routes/api/[...rest]/+server.ts`, `packages/core/openapi.json`, `tests/unit/openapi-contract.test.ts`

### ENG-06 Audit findings are re-verified against code before acting

**Decided:** 2026-06 · **Source:** [2026-06-12-full-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-12-full-audit-remediation.md)

About half of historical audit findings were false positives, so each finding is re-verified against current code first. Declined findings not to reopen: per-judge scoreboard amplification (throttled, see DAT-11 in data.md); removing the Prisma namespace export; streaming `listProblemSubmissions` (negligible gain, risky); reading cgroup `memory.peak` inside a shared container (overreports runner memory).

- Rule: re-read the code before fixing a finding; do not trust code comments' safety arguments.

### ENG-07 Cleanups keep the app/package layers and behavior

**Decided:** 2026-09 · **Source:** [2026-09-24-codebase-clarity](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-24-codebase-clarity.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md)

Organization work stays within the `apps/` and `packages/` layers, grouping by domain or runtime responsibility, and preserves behavior, public APIs and migrations. `hooks.server.ts` stays one ordered request lifecycle, and cohesive modules are not split for line count.

- Rejected: splitting modules only to reduce line count; compatibility re-exports or shims after a move; new dependencies for organization or dead-code checks.
- Rule: component tests live under `tests/component/` and are selected by directory; application unit tests live in `tests/unit/application/`.
- Rule: generated artifacts (`DATABASE.generated.md`, paraglide runtime) name their source and regeneration command.
- Rule: zero-comment rule, enforced by `pnpm lint:comments`.
- Code: `apps/web/src/hooks.server.ts`, `tests/component/`, `tests/unit/application/`, `scripts/check-comments.mjs`

### ENG-08 Local databases are built from migrations, not `prisma db push`

**Decided:** 2026-09 · **Source:** [#598](https://github.com/NOJV-TW/NOJV/pull/598), [#599](https://github.com/NOJV-TW/NOJV/pull/599)

Triggers such as the lifecycle schedule identity (`timerFingerprint`, `scheduleRevision`), security generation and submission context exist only in migration SQL, so a pushed database accepts writes the app depends on the database to reject or fill. Local setup uses `pnpm db:deploy` / `prisma migrate reset`, and the demo seed refuses a database missing any migration-defined trigger. The Vitest integration and Playwright global setups rebuild their marked test database the same way production is built: after the marker proof, they drop and recreate the `public` schema in the proven transaction, then run `prisma migrate deploy`.

- Rejected: a `db:push` script for local setup; setting trigger-maintained columns in the seed.
- Rejected: test setup with `prisma db push` followed by a regex replay of CHECKs, expression indexes, raw FKs and triggers parsed out of migration SQL (it silently missed triggers and re-added constraints that contract migrations dropped).
- Code: `packages/db/prisma/seeds/migration-triggers.ts`, `tests/setup/migrate-test-database.ts`, `tests/integration/db/migration-constraints.test.ts`

### ENG-09 CI trusts Turborepo and pnpm store caches

**Decided:** 2026-09 · **Source:** [#593](https://github.com/NOJV-TW/NOJV/pull/593)

Cold installs recompiled native addons and every job rebuilt unchanged packages. Setup restores the pnpm store with a same-month fallback key, and Repository checks save a Turborepo cache pruned to its run's task hashes, so a cache hit stands in for running build, typecheck or lint in the gate.

- Rejected: exact-lockfile-only store cache (every Renovate bump is a full cold install); uploading build artifacts between jobs (serializes parallel jobs).
- Rule: a file a Turborepo task reads outside its package is listed in `turbo.json` `globalDependencies`, and every file it writes matches its `outputs`.
- Code: `.github/actions/setup/action.yml`, `.github/workflows/ci.yml`, `turbo.json`

### ENG-10 `nojv` stays in the monorepo and shares the system version

**Decided:** 2026-12 · **Source:** [PR #694](https://github.com/NOJV-TW/NOJV/pull/694), PR (CLI lockstep version), [PR #707](https://github.com/NOJV-TW/NOJV/pull/707)

`packages/cli` is published to npm as `@nojv/cli`, which installs the `nojv` binary; it exports no library (ENG-05). It lives in this repository and bundles `@nojv/core` (the contract from `@nojv/core/api`, and shared enums, schemas and local-judging helpers from the root entry), because the contract and the server change together and every other workspace package is private. The repository has one version number: each system release tag `vX.Y.Z` that passes the release validation (OPS-04) also publishes `@nojv/cli@X.Y.Z` from `release-cli.yml`, with npm trusted publishing (OIDC) and provenance, once the repository variable `NOJV_NPM_PUBLISH` is `true`. The CLI reports the server release it was built with, `MIN_CLIENT_VERSION` is a system version, and release notes live with the system release: after the npm publish, `release-cli.yml` creates the GitHub release `vX.Y.Z` with the npm link and generated notes. The repository keeps `packages/cli` at `0.0.0` (`UNRELEASED_CLIENT_VERSION`), a build from source: the minimum-version gate and the update notice skip it, which changes no security property because the client header is self-asserted (SEC-07). Coder stamps its CLI from the release tag and treats unreleased builds the same way.

- Rejected: independent Changesets semver for `nojv` (2026-12, PR #694): two version lines in one repository, a version PR to merge for every CLI change, and a minimum client version unrelated to the server release that needs it.
- Rejected: a separate `nojv-cli` repository with a published contract or a synced snapshot of it: more moving parts for a one-maintainer project, and CI could no longer test the CLI against the real server. Revisit when the CLI has outside contributors or the API is stable.
- Rejected: a long-lived npm token in repository secrets; publishing `@nojv/core` so the CLI can depend on it.
- Rule: the repository never holds a released version in `packages/cli/package.json`; only the release workflow stamps it from the tag.
- Rule: `nojv` imports only `@nojv/core` (`@nojv/core/api` and the root entry) from the workspace, and bundles it.
- Code: `packages/cli/`, `.github/workflows/release-cli.yml`, `packages/core/src/api/client.ts`, [CLI release](../runbooks/cli-release.md)
