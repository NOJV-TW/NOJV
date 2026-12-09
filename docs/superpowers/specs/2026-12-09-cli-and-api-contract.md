# `nojv`: a command-line product and SDK on a contract-defined API

**Status:** Direction approved by owner on 2026-12-10, no implementation · **Touches:** ENG-05, SEC-07, SEC-08

## Goal

NOJV gets a second interface. The web app is the graphical one; `nojv` is the text one. A student, a teacher or an LLM agent working for them (Claude Code, Codex, Cursor) can do the platform's work from a shell, without a browser or a browser MCP.

`nojv` is a product, not a wrapper around endpoints. Its commands follow what people do ("what is due", "work on this problem", "publish this problem"), as the pages of the web app do.

The same npm package exports an SDK so third parties can build on NOJV.

## Layers and what each one promises

| Layer           | For                                 | Compatibility promise                                                               |
| --------------- | ----------------------------------- | ----------------------------------------------------------------------------------- |
| `nojv` commands | People and agents                   | Commands, flags, `--json` output and exit codes follow semver                       |
| `nojv` SDK      | Third-party JavaScript / TypeScript | Exported functions and types follow semver                                          |
| HTTP API        | Our own clients (web, CLI, SDK)     | None to outsiders. Supported `nojv` versions keep working; nothing else is promised |

The HTTP API is not a public product. A credential is a way to sign in to `nojv`; it is not an invitation to call endpoints with other tools. The server cannot tell `nojv` from another program that sends the same headers, so this is a product boundary and not a security control. What a credential can do is decided only on the server.

Each contract operation carries a `public` flag, all `false` at first. If a non-JavaScript integration is ever needed, selected operations are flagged public, their documentation is generated, and the compatibility promise starts for those operations only.

Business rules stay on the server: deadlines, cooldowns, permissions and scoring. `nojv` owns workflow and local state: workspace directories, local judging, credentials and output.

## Owner decisions

| Topic                | Decision                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nature of the CLI    | A standalone product organised by task, the peer of the web app. Not a mirror of the API                                                              |
| Feature scope        | Everything the web app does, in one release, except the items under [Not in the CLI](#not-in-the-cli)                                                 |
| Exams and contests   | A participant cannot use `nojv` for a running exam or contest. Staff manage both from `nojv`                                                          |
| Assignments          | No switch to disable CLI submission; a student can paste code into the web page anyway                                                                |
| Third parties        | Supported through the SDK in the same package. The HTTP API stays unpromised and can be opened operation by operation later                           |
| Generic API command  | None. There is no `nojv api`                                                                                                                          |
| Credentials          | Sign-in for `nojv` only. Browser authorization and a pasted token, modelled on `hf auth login`                                                        |
| Location and version | `packages/cli` in this repository, with its own semver independent of the web release. Published to npm as `nojv` automatically                       |
| Contract framework   | oRPC 1.x, contract-first, contract in `@nojv/core`                                                                                                    |
| URL versioning       | No `/api/v1` prefix (as ENG-05)                                                                                                                       |
| API quality          | Every operation follows the [API design rules](#api-design-rules). Nothing keeps an old status code or error shape for convenience                    |
| Migration scope      | Every `/api` route ends up in the contract. Routes the CLI needs move with the CLI work; routes only the web app calls move after the Node 26 upgrade |
| WASM-OJ              | Not forked. Local judging uses the published `@wasm-oj/*` packages; the owner asks upstream for maintainer rights                                     |
| Documentation        | Every affected document is updated in the PR that changes the behavior; see [Documentation](#documentation)                                           |

Why the repository and versioning choice: no surveyed CLI follows its server's deploy version. `gh`, Stripe, Supabase, Netlify and Railway keep the CLI in its own repository, usually because the server is closed or the CLI is written in another language. Vercel (`vercel/vercel`, `packages/cli`) and Cloudflare (`workers-sdk`, `wrangler`) keep a TypeScript CLI in a monorepo with its own version and release it with changesets. NOJV is public, single-language and maintained by one team, so it follows the second group. Hugging Face ships `hf` inside its SDK package, which is the model for shipping the CLI and SDK together.

## Not in the CLI

| Excluded                                                                              | Reason                                                                                                                                       |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Taking an exam: reading its problems, submitting, asking                              | Owner decision; exam integrity                                                                                                               |
| Taking part in a running contest: reading its problems, submitting, asking            | Owner decision; contest integrity. After the contest ends, reading, upsolving and the scoreboard work                                        |
| Viewing or regenerating a candidate's temporary exam password                         | A leaked credential would let its holder sign in as candidates (SEC-02 security mail), and exams are closed to the CLI for candidates anyway |
| Platform administration (`/admin`)                                                    | Credentials never carry admin elevation (SEC-05)                                                                                             |
| Account security: factors, passkeys, password, sign-in methods, credential management | These require step-up (SEC-04, SEC-08)                                                                                                       |

Both participant rules are enforced on the server: a credential request made as a participant against a running exam or contest gets `403` with code `exam_cli_forbidden` or `contest_cli_forbidden`. The existing rule that rejects every credential request while its owner has an active page-locked exam session stays.

## Features

| Area        | For students                                                       | For teachers, assistants and organisers                                                            |
| ----------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Overview    | What is due across courses, upcoming contests, notifications       | The same, plus activities they manage                                                              |
| Courses     | List, detail, announcements                                        | Create, copy from a past course, settings, members, analytics                                      |
| Assignments | List, detail, problems, own scores                                 | Create, edit, schedule, problems and points, extend deadline, score overrides, live submissions    |
| Problems    | Browse, read, open a workspace, bookmark                           | Create, edit, test cases, checker and interactor, bundle pull and push, publish, fork, local check |
| Working     | Run samples locally, submit, wait for the verdict, history, source |                                                                                                    |
| Contests    | List, register, scoreboard, virtual and upsolve after the end      | Create, edit, problems, clarifications, announcements, scoreboard, rejudge                         |
| Exams       | Listed with times only                                             | Create, edit, roster, network rules, proctoring view, violations and IP reset, results, release    |
| Grades      | Own grades                                                         | Course gradebook, CSV export                                                                       |
| Rejudge     |                                                                    | Start, watch, cancel                                                                               |
| Posts       | Editorials, discussions, comments, votes, reports                  | Moderation that the web app offers to staff                                                        |
| Plagiarism  |                                                                    | Run a report, list pairs, compare sources, flag                                                    |

A student's working loop:

```bash
nojv todo                    # what is due, by deadline
nojv open hw3/p2             # workspace directory: statement, samples, starter code, remembered context
cd hw3-p2 && nojv test       # run the samples locally
nojv submit                  # problem and assignment come from the directory; waits for the verdict
nojv status                  # best score and attempts for this problem in this assignment
```

Rules for every command, chosen so agents can drive them:

- `--json` prints one JSON document on stdout; human text goes to stderr.
- No command needs a prompt. Without a TTY, sign-in prints the URL and code and polls.
- Destructive commands show what would be removed and do nothing without `--yes`.
- Exit codes: `0` success, `1` error, `2` invalid input, `3` unauthenticated or forbidden, `4` rate-limited or cooling down.
- Errors print the server's problem-details body, so `code` and `Retry-After` are visible.
- The package ships a `SKILL.md` that teaches an agent the common loops.
- `nojv` reports a newer published version once a day at most, and `nojv update` installs it.

The command list is designed per area in each delivery step, from the corresponding web pages.

## Credentials

`nojv auth login` offers two methods.

**Browser authorization** follows RFC 8628. `nojv` requests a device code, prints a URL and a short code, and polls. The `/device` page requires a signed-in session and a fresh step-up, shows the device name, and lets the user approve or deny. The credential expires after 30 days and is renewed by signing in again. Pending requests live in Redis for ten minutes with the device code hashed; user codes use the unambiguous alphabet of the exam passwords; code entry is rate-limited; a temporary exam-password session cannot approve.

**Pasted token** stores a token created on the account page, for machines where the browser flow is inconvenient, such as a CI job.

Both kinds grant the same thing: what the account may do in `nojv`. Selectable scopes are removed, and with them the scope column, the scope picker and the per-operation scope. An operation either accepts credentials or it does not; the owner's role and the domain's object checks decide the rest. Tokens issued before this change are revoked when delivery step 1 ships, so no restricted token is silently widened.

The account page changes from "API tokens" to "CLI sign-ins": one row per device or token with its name, last use and expiry, each revocable. Creating, viewing and revoking still need a fresh step-up (SEC-08).

`NOJV_TOKEN` overrides stored credentials. `NOJV_URL` selects the server and defaults to `https://nojv.tw`. Credentials are stored per profile in `~/.config/nojv/credentials.json` with mode `0600`.

Every credential request carries `X-NOJV-Client: <cli|sdk>/<version>`. A credential request without it is refused. A version below the supported minimum gets `426` with code `upgrade_required` and the minimum version, which replaces URL versioning.

## API design rules

They apply to every contract operation and follow RFC 9110, RFC 9457, RFC 6750 and RFC 8628.

1. **Resources are plural nouns.** Nesting expresses ownership only (`/api/courses/{courseId}/grades`). An action with no resource is a `POST` to a collection that records it (`POST /api/rejudges`).
2. **Methods keep their HTTP meaning.** `GET` is safe; `PUT` and `DELETE` are idempotent; a creating `POST` returns `201` with `Location`; work that finishes later returns `202` with `Location` to a status resource; `DELETE` returns `204`.
3. **One error format.** `application/problem+json` with `type`, `title`, `status`, `detail` and a stable `code`. Validation errors list each field. Clients branch on `code`. Domain code raises typed errors; no handler matches message text.
4. **Standard headers carry standard facts.** A cooldown or rate limit is `429` with `Retry-After`. Missing credentials are `401` with `WWW-Authenticate: Bearer`. An operation that does not accept credentials answers a credential request with `403` and code `credential_not_accepted`.
5. **One list shape.** `limit` and `cursor` in, `{ items, nextCursor }` out. `GET /api/submissions`, which returns three shapes today, is split into operations with one shape each.
6. **Filters are query parameters named after the field.** A context is named by its own id (`assignmentId`, `contestId`).
7. **Consistent values.** camelCase fields, RFC 3339 UTC times, opaque string ids, bare single resources. The device-flow endpoints use the snake_case names RFC 8628 defines.
8. **Binary content is typed.** A problem bundle is `application/zip` with `Content-Disposition`.
9. **Every operation is generated into the API reference** with a stable `operationId`, summary and error codes.

## Architecture

- **Contract.** `@nojv/core` declares each operation: method, path, input and output schemas, error codes, whether credentials are accepted, `public` flag. `apps/web/src/routes/api/[...rest]/+server.ts` mounts oRPC's `OpenAPIHandler`. SvelteKit matches specific routes first, so a route moves by deleting its `+server.ts` and declaring the same path.
- **Handlers are thin.** Each calls the `@nojv/application` function that the page loader or form action already uses. Where the logic lives in a route or a component today, it moves down first: the grades CSV builder moves from `courses/[courseId]/grades/+page.svelte` to `@nojv/core`; the two rejudge entry points merge into `POST /api/rejudges`.
- **Two entry points for a while.** Web form actions stay. A form action and an API operation that do the same thing call the same application function. They converge when the web app adopts the contract client, after the Node 26 upgrade.
- **Generated from the contract:** the credential allowlist in `acl.ts`, the API reference, and the typed client used by the CLI and exported as the SDK.
- **Drift is caught in CI.** The generated OpenAPI document is committed and compared; outputs are validated against the contract in tests; the CLI's `--json` shapes and the SDK's exported types have snapshot tests.
- **Package.** `packages/cli` holds the SDK (`src/sdk`), the commands, and local judging. It bundles its workspace dependencies because `@nojv/core` is private. Local judging imports `@wasm-oj/server` (`createServerEngine`) with the toolchain packages. They are not dependencies of `nojv`: the toolchains total about 230 MB unpacked (Python 5, JavaScript 8, Java 33, Go 42, Clang 56, Rust 88) and `@wasm-oj/server` requires Node 24.18 or later. On first use of a language, `nojv` installs the pinned `@wasm-oj/server` and that language's toolchain into its cache directory and imports them from there, so the rest of the CLI stays small and runs on older Node versions. The pins equal the ones the web app uses for its browser Test, so both give the same result.

Verified on oRPC 1.17.3 with Zod 4 on 2026-12-09: contract procedures expose metadata at `procedure["~orpc"]`; `OpenAPIHandler.handle(request, { prefix, context })` returns `{ matched, response }`; `customErrorResponseBodyEncoder` replaces the error body; the error media type is not configurable, so the route sets `application/problem+json`; `OpenAPIGenerator` with `ZodToJsonSchemaConverter` from `@orpc/zod/zod4` documents a contract, and its error schemas must be replaced with the problem-details schema.

## Release

- `packages/cli` is versioned with changesets. A PR that changes the CLI or SDK adds a changeset; merging the generated version PR publishes to npm from GitHub Actions with trusted publishing (OIDC) and provenance. No npm token is stored.
- Versions start at `0.x` and are published from the first delivery step that has a working command, so the pipeline is exercised early. `1.0.0` marks feature completeness.
- The web release (`v*` tags, Flux) is unchanged and independent.
- The owner creates the npm account or organisation, claims the `nojv` name and configures the trusted publisher. `nojv` was unclaimed on 2026-12-09.

## Delivery

Each step is one PR that ships on its own. Each gets its own implementation plan under `docs/superpowers/plans/` when it starts.

1. **Contract and credential foundation.** oRPC mount, problem details, typed domain errors with correct status codes, client header and minimum-version gate, removal of scopes and revocation of existing tokens, allowlist and API reference generated from the contract, the ten existing token routes moved, public API document removed.
2. **Package, SDK, release pipeline and the student loop.** `packages/cli`, changesets and publishing, pasted-token sign-in, overview, courses, assignments, problems, workspace, submit, status, history, notifications, participant block for exams and contests, `SKILL.md`, `/docs` rewritten.
3. **Browser authorization.** Device flow, `/device`, the "CLI sign-ins" account page.
4. **Local judging.** `nojv test` and `nojv problem check`.
5. **Problem authoring.**
6. **Courses, members, assignments, grades, overrides, rejudge.**
7. **Contests and clarifications.**
8. **Exam management and proctoring.**
9. **Posts, comments and plagiarism.** `nojv` 1.0.0.
10. **Remaining web-only routes** into the contract, after the Node 26 upgrade; the web app adopts the contract client.

## Documentation

Updated in the PR that changes the behavior.

| Document                                                                      | Change                                                                                                                       |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `/docs` in the web app                                                        | Becomes the `nojv` guide: install, sign in, commands, `--json`, SDK. The public token API page goes                          |
| `/docs/internal`, `apps/web/src/lib/server/openapi/`                          | API reference generated from the contract; `/api/openapi.public.json` removed                                                |
| `packages/cli/README.md`, `SKILL.md`, changelog                               | New                                                                                                                          |
| `AGENTS.md`, `README.md`, `packages/AGENTS.md`, `docs/README.md`              | Repository layout, commands, task map                                                                                        |
| `docs/decisions/engineering.md` ENG-05                                        | API is contract-defined and not public; three layers; client-version gate replaces a public promise                          |
| `docs/decisions/security.md` SEC-07, SEC-08                                   | Credentials are `nojv` sign-ins with one grant; scopes removed; generated allowlist; device authorization; participant block |
| `docs/decisions/product-ui.md`, `docs/product/PRODUCT_SENSE.md`               | The CLI as a second interface; what it deliberately omits                                                                    |
| `docs/architecture/ARCHITECTURE.md`, `FRONTEND.md`, `REDIS.md`, `DATABASE.md` | Contract layer, route table and request pipeline, device-flow keys, credential fields                                        |
| `docs/operations/SECURITY.md`, `THREAT_MODEL.md`, `DEPLOYMENT.md`             | Credential model, leaked-credential and device-code phishing scenarios, npm release                                          |
| `docs/features/`                                                              | New `cli.md`; `exams.md`, `contests.md`, `proctoring.md`, `login-security.md` gain the CLI rules                             |
| `docs/runbooks/testing.md`, `docs/runbooks/README.md`                         | CLI test layer; a CLI release runbook                                                                                        |
| `apps/web/messages/*.json`                                                    | Account page wording                                                                                                         |
| `docs/operations/QUALITY_SCORE.md`                                            | Open items left by each step                                                                                                 |

## Testing

- Unit: contract-derived allowlist, generated reference equals the committed one, error mapping, shared builders.
- Integration (`tests/integration/http`): every operation with a credential, covering role, object access and output validation; participant block; client header and minimum version; device flow including expiry, denial and `slow_down`.
- CLI: commands run against the integration server with `--json`, asserting output and exit codes; SDK type snapshot.
- Release: a dry-run publish in CI on every PR that touches `packages/cli`.

## Open points

- Bundle upload and download go through `OpenAPIHandler` if it can stream a 60 MB zip without buffering it twice; delivery step 5 measures this and keeps a plain route only if it cannot.
- Delivery step 4 starts with a spike that runs `createServerEngine` from a cache directory on macOS, Linux and Windows.
