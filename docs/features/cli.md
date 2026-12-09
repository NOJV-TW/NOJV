# Feature: nojv CLI and SDK

Acceptance spec for `nojv`, the npm package that holds the command-line interface and the JavaScript SDK. The CLI is organised by task as the text-interface peer of the web app; the SDK is `createClient` from the same package. Both talk to the internal HTTP API defined by the oRPC contract, which promises nothing to other clients (ENG-05). Decisions: ENG-05, ENG-10, SEC-07, SEC-08, UI-25. Release procedure: [CLI release](../runbooks/cli-release.md). Account page: [Login and security — CLI sign-ins](login-security.md#cli-sign-ins).

## Key code

- `packages/cli/src/cli.ts` — argument parsing, global options, `--json`, exit codes
- `packages/cli/src/commands/` — `auth.ts` (sign-in), `student.ts` (overview, courses, assignments, problems, workspace, submit, notifications), `judge.ts` (local judging), `contests.ts` (contests, clarifications), `exams.ts` (exam management), `posts.ts`, `plagiarism.ts`, `update.ts`
- `packages/cli/src/judge/` — local judging on the pinned `@wasm-oj/*` runtime
- `packages/cli/src/lib/` — `config.ts` (credential and cache paths), `command.ts` (server and profile resolution), `workspace.ts`, `update-check.ts`, `errors.ts`
- `packages/cli/src/sdk/client.ts` — `createClient`, `NojvApiError`
- `packages/core/src/api/` — contract (`op` / `cli` builders), `CLIENT_HEADER`, `MIN_CLIENT_VERSION`, `findApiOperation`
- `apps/web/src/hooks.server.ts` (`authenticateApiToken`), `apps/web/src/lib/server/api/` (handler, procedure middleware, `participant-block.ts`, router)
- `packages/application/src/api-token/` — `lifecycle.ts` (credentials), `device.ts` (device flow)
- `apps/web/src/routes/(app)/device/` — browser approval page
- Tests: `tests/integration/http/cli-{api,contests,exams,posts}.test.ts`, `tests/unit/cli/`, `tests/unit/core/api-operations.test.ts`, `tests/unit/openapi-contract.test.ts`, `tests/unit/web/request-security.test.ts`

## Commands

| Command                                            | Result                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `nojv auth login`, `logout`, `whoami`              | Sign in through the browser or with a token; forget the local credential; show the account                                           |
| `nojv todo`                                        | Open and upcoming assignments, exams and contests, by deadline                                                                       |
| `nojv courses list`, `show`                        | Own courses; one course's overview and announcements                                                                                 |
| `nojv assignments list`, `show`                    | Assignments across courses (`--course`, `--status`); problems, points and own scores                                                 |
| `nojv problems list`, `show`, `bookmark`           | Browse, read (`--assignment` for an assignment context), bookmark or `--remove`                                                      |
| `nojv open`                                        | Create a problem workspace directory                                                                                                 |
| `nojv test`                                        | Judge the workspace source locally on its samples and `tests/*.in`                                                                   |
| `nojv problems check`                              | Judge a problem directory's reference solutions locally (with its checker or interactor)                                             |
| `nojv problems reference`                          | Submit a reference solution to the server; an accepted one is required before `nojv problems publish`                                |
| `nojv submit`, `nojv status`                       | Submit the workspace and wait for the verdict; best score and attempts for the workspace                                             |
| `nojv submissions list`, `show`, `source`          | Own submissions, one submission's result (`--wait`), download its source                                                             |
| `nojv notifications list`, `read`, `clear`         | List; mark one or `--all` read; delete one, or every read one with `--read --yes`                                                    |
| `nojv contests …`                                  | List, show, register, unregister, scoreboard, problems; organisers create, update, publish, delete                                   |
| `nojv clarifications …`                            | List, ask; staff answer, dismiss, delete                                                                                             |
| `nojv exams …`                                     | List; course staff show, create, update, publish, delete, problems, roster, network, proctor, violations, reset-ip, release, results |
| `nojv posts …`, `nojv comments …`                  | Problem discussions and editorials: list, show, create, edit, delete, vote, report; comment                                          |
| `nojv plagiarism …`                                | Staff: run, status, pairs, compare, flag, unflag                                                                                     |
| `nojv update`                                      | Install the latest published `nojv` with npm; `--check` only reports                                                                 |
| Global: `--json`, `--profile`, `--url`, `-h`, `-v` | Machine output, credential profile, server, help, version                                                                            |

Not in the CLI: taking an exam, taking part in a running contest or a virtual contest, viewing or regenerating temporary exam passwords, `/admin`, and account security including creating or revoking CLI credentials (UI-25). Course management, problem authoring and upload, grading and rejudging are not built yet ([Quality Ledger](../operations/QUALITY_SCORE.md#code-and-product)).

## Acceptance criteria

### Sign-in

- Given a user runs `nojv auth login`, when the CLI starts a device authorization (`POST /api/device-authorizations`, client name `nojv on <hostname>`), then it prints the `/device` URL and an eight-letter user code (`XXXX-XXXX`, consonants only) on stderr, opens the browser only when stdout is a terminal, `--no-browser` is absent and the URL is on the server's own origin, and polls every 5 seconds.
- Given the request is pending, when the CLI polls `POST /api/device-authorizations/token` with `deviceCode`, then it gets 400 `authorization_pending`, or `slow_down` when it polls again within 4 seconds, after which it waits 5 seconds longer per poll.
- Given a signed-out visitor opens `/device`, then they are sent to `/signin` and returned to `/device`. Given a signed-in user enters a pending code in any case or punctuation, then the page shows the client name and expiry and offers approve or deny. When the account has a TOTP or passkey factor, approving or denying first requires a fresh step-up; without a factor the signed-in session suffices.
- Given the user approves, when the CLI next polls, then it receives `{ accessToken, tokenType: "Bearer", expiresAt }` once; the credential expires after 30 days and is named after the client. A second exchange of the same device code returns `invalid_grant`.
- Given the user denies, then polling returns `access_denied` and the CLI exits 3. Given 15 minutes pass without a decision, then the code is unknown to `/device`, polling returns `expired_token`, and the CLI exits 3.
- Given a token created under Account → CLI sign-ins, when the user runs `nojv auth login --with-token` with the token on stdin (or `--token <token>`), then the CLI verifies it with `GET /api/me` and stores it.
- Given a successful sign-in, then the CLI writes the profile (server origin, token, username) to `credentials.json` in `NOJV_CONFIG_DIR`, else `%APPDATA%\nojv` on Windows, else `$XDG_CONFIG_HOME/nojv` or `~/.config/nojv`, with the directory mode `0700` and the file mode `0600`.
- Given several profiles (`--profile <name>` or `NOJV_PROFILE`, default `default`), when a command runs, then the server is `--url`, else `NOJV_URL`, else the profile's server, else `https://nojv.tw`; the stored token is sent only when that server's origin equals the profile's; `NOJV_TOKEN` overrides the stored token. A server that is not `https`, other than `http` on `localhost`, `127.0.0.1` or `[::1]`, is refused with exit 2.
- Given `nojv auth logout`, then the local profile is removed and the server-side credential stays valid until it expires or is revoked on the account page.

### Requests from the CLI and SDK

- Every CLI request sends `X-NOJV-Client: cli/<version>`; the SDK sends `sdk/<version>` unless the caller sets `client`.
- Given a bearer credential, when the operation is not marked `cli` in the contract (or is not a contract operation), then the server answers 403 `credential_not_accepted`.
- Given a bearer credential without a valid `X-NOJV-Client` header, then 400 `client_required`; given a version below `MIN_CLIENT_VERSION`, then 426 `upgrade_required` with `minimumVersion`.
- Given an unknown, revoked or expired credential, or a disabled owner, then 401 with `WWW-Authenticate: Bearer`. Bearer attempts are limited per IP before the credential lookup.
- Given an admin's credential, then the request acts with teacher permissions; admin mode is never available through a credential.
- Given an anonymous device-flow request, then a valid `X-NOJV-Client` header satisfies the CSRF custom-header requirement in place of `X-Requested-With: fetch`; a foreign `Origin` is still refused.
- Errors are `application/problem+json` with `type`, `title`, `status`, `detail` and a stable `code`; validation errors are 400 `invalid_request` with `issues`; a 429 carries `Retry-After`.
- Contract reads and device-flow calls share the 300 per minute API limit; writes share the 10 per minute write limit, keyed by user.
- Given a successful credential request, then the credential's last use, IP and client string are recorded for the account page.

### Exams and contests

- Given the owner has an active session in a page-locked exam, when any credential request arrives, then 403 `exam_cli_forbidden`.
- Given a credential request that submits in, or lists submissions for, an exam context, then 403 `exam_cli_forbidden`.
- Given a virtual-contest context, or a contest the caller does not manage between its start and end, then 403 `contest_cli_forbidden`. After the contest ends, submitting and reading work; contest managers are never blocked.
- Given a contest the caller does not manage, then reading one of its problems (`problems.get` with `contestId`) follows the same running-contest block; contest detail, the problem list and the scoreboard stay readable, and `nojv contests problems` shows the caller's status per problem after the contest ends.
- Given a credential request for an exam's management operations by anyone other than its course staff, then 403 `exam_cli_forbidden`. Students see only exam times and status in `nojv exams list`. Exam detail exposes whether exam passwords are enabled, never a password.
- Given an exam clarification, then a credential can never ask one, and reads it only when the caller may see question authors (staff); contest clarifications follow the running-contest block.

### Workspace and submission

- Given `nojv open <problemId>` or `nojv open <assignmentId>/<letter>` (a problem ID, display ID or `p<N>` also works after the slash), then the CLI creates a directory named after the problem or the assignment and letter with `README.md` (the statement), `samples/<n>.in` and `.out`, the source file with starter code for `--language` (default `cpp` when allowed, else the first allowed language), and `.nojv/workspace.json` recording the server, problem, context, language, source file, limits and samples. A multi-file problem writes its workspace files inside the directory only and records the editable ones.
- Given an existing workspace, then `nojv open` refuses with exit 2 (`workspace_exists`) unless `--force` is given; `--force` rewrites the statement and samples and keeps existing source files.
- Given a language the assignment does not allow, then `nojv open` exits 2.
- Given `nojv submit` inside a workspace, then the CLI submits the source file (or every editable file of a multi-file problem) in the workspace's context, prints the submission ID and waits up to `--timeout` seconds (default 300) for the verdict; `--no-wait` returns after the submission is accepted.
- Given `nojv submit` outside a workspace, then it exits 2 (`no_workspace`). A workspace file path that leaves the directory is refused (`source_outside_workspace`).
- Given `nojv status` in an assignment workspace, then it prints the problem's points, best score, attempts and the assignment deadline; elsewhere it derives best score and count from the user's submissions.

### Local judging

- Given `nojv test` in a workspace, then the CLI compiles the source (`--file`, `--language`) and runs the recorded samples plus every `tests/<name>.in` (compared with `<name>.out` when present) (`--case` picks one), under the workspace's time and memory limits, prints a per-case table and exits 1 unless all pass. No case exits 2 (`no_testcases`).
- Given `nojv problems reference <problem> <file...> --language <lang>`, then the CLI submits the file (one file as source code, several as a multi-file workspace) as the problem's reference solution, waits for the verdict and prints it; an accepted reference is what `nojv problems publish` requires.
- Given `nojv problems check [dir]`, then the CLI compiles the reference solutions in `solutions/` (or `--solution`, repeatable), and the checker or interactor when present, runs them against the directory's cases with `--time-limit` (100–30000 ms, default 1000) and `--memory-limit` (16–1024 MB, default 256), and reports each solution's verdict, exiting 1 unless every solution is accepted. No solution exits 2 (`no_solutions`); a judge program that does not compile exits 1.
- Given the first local run, then the CLI installs the pinned `@wasm-oj/server` and toolchain packages into its cache directory (`NOJV_CACHE_DIR`, `%LOCALAPPDATA%\nojv\cache` or `$XDG_CACHE_HOME/nojv`) with `npm install --ignore-scripts`, and builds the native runtime with `cargo`, which needs Rust; `NOJV_WASM_OJ_RUNTIME_DIR` points at a prebuilt runtime instead. Nothing runs on the server.

### Output, exit codes and updates

- Given `--json`, then stdout holds exactly one JSON document: the command result, or `{ "error": { ... } }` with the server's problem details and `retryAfterSec`. Progress messages go to stderr. No command prompts; only `--with-token` reads stdin.
- Given `nojv notifications clear --read` without `--yes`, then nothing is deleted and the result is `{ "deleted": false, "dryRun": true }`.
- Exit codes: `0` success; `1` other errors; `2` invalid usage, HTTP 400 or 422; `3` not signed in, HTTP 401 or 403, denied or expired sign-in; `4` HTTP 429, including submission cooldowns and daily attempt limits.
- Given stderr is a terminal and neither `CI` nor `NOJV_NO_UPDATE_CHECK` is set, then after a command the CLI checks the npm registry at most once a day (stamp in the cache directory, 1.5-second timeout, silent on failure) and prints a notice when a newer version exists. `nojv update` installs it with `npm install --global`.

### SDK

- `import { createClient, NojvApiError } from "nojv"` returns a client typed from the contract; `createClient({ url, token, client, fetch })` defaults to `https://nojv.tw`.
- A non-2xx response throws `NojvApiError` with `status`, `code`, `problem` and `retryAfterSec`.
- The package runs on Node.js 20.12 or later and bundles `@nojv/core/api`; it has no other workspace dependency.

## Test ownership

- Unit: contract operation lookup and the credential flag, client header parsing and version comparison, CSRF bypass rules, the committed OpenAPI document equal to the generated one.
- Unit (`tests/unit/cli/`): local judging case discovery, engine, report and runtime installation.
- Integration (`tests/integration/http/cli-api.test.ts`): `/api/me` with a credential and recorded client, `client_required`, `upgrade_required`, `credential_not_accepted`, 401 challenge, problem details, the exam and running-contest blocks, device approval and single-use exchange. `cli-contests`, `cli-exams` and `cli-posts` cover those operations with a credential.
- No test runs `nojv` commands end to end.
- Release workflow: build, `--version` and `--help` smoke test and a dry-run publish on PRs that touch the package ([CLI release](../runbooks/cli-release.md)).
