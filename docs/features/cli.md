# Feature: nojv CLI

Acceptance spec for `nojv`, the command-line interface on npm. It is organised by task as the text-interface peer of the web app and talks to the HTTP API defined by the oRPC contract. That API is documented and may be called directly, but only `nojv` is supported and nothing is promised to other clients (ENG-05). Decisions: ENG-05, ENG-10, SEC-07, SEC-08, UI-25. Release procedure: [CLI release](../runbooks/cli-release.md). Account page: [Login and security — CLI sign-ins](login-security.md#cli-sign-ins).

## Key code

- `packages/cli/src/cli.ts` — argument parsing, global options, `--json`, exit codes
- `packages/cli/src/commands/` — `auth.ts` (sign-in), `student.ts` (overview, courses, assignments, problems, workspace, submit, submissions, notifications), `judge.ts` (local judging), `courses.ts` (course staff), `assignments.ts` (assignment staff), `grading.ts` (grades, overrides, feedback), `rejudges.ts`, `problem-authoring.ts`, `contests.ts`, `clarifications.ts`, `exams.ts` (exam management), `posts.ts`, `plagiarism.ts`, `update.ts`
- `packages/cli/src/judge/` — local judging on the pinned `@wasm-oj/*` runtime
- `packages/cli/src/lib/` — `config.ts` (credential and cache paths), `client.ts` (typed contract client), `command.ts` (server and profile resolution, `confirm` dry runs), `args.ts` (option parsing, local times, stdin), `context.ts` (`--assignment | --exam | --contest`), `problem-ref.ts`, `members.ts`, `verdict.ts`, `files.ts`, `format.ts`, `workspace.ts`, `npm.ts`, `update-check.ts`, `errors.ts` (`NojvApiError`, exit codes)
- `packages/core/src/api/` — contract (`op` / `cli` / `anonymous` / `draft` builders), `CLIENT_HEADER`, `MIN_CLIENT_VERSION`, `findApiOperation`
- `apps/web/src/hooks.server.ts` (`authenticateApiToken`), `apps/web/src/lib/server/api/` (handler, procedure middleware, `participant-block.ts`, router)
- `packages/application/src/api-token/` — `lifecycle.ts` (credentials), `device.ts` (device flow)
- `apps/web/src/routes/(app)/device/` — browser approval page
- Tests: `tests/integration/http/cli-{api,authoring,binary,contests,courses,exams,posts}.test.ts`, `tests/unit/cli/`, `tests/unit/core/api-operations.test.ts`, `tests/unit/openapi-contract.test.ts`, `tests/unit/web/request-security.test.ts`

## Commands

| Command                                            | Result                                                                                                                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nojv auth login`, `logout`, `whoami`              | Sign in through the browser or with a token; forget the local credential; show the account                                                                                 |
| `nojv todo`                                        | Open and upcoming assignments, exams and contests, by deadline                                                                                                             |
| `nojv courses list`, `show`                        | Own courses; one course's overview and announcements                                                                                                                       |
| `nojv assignments list`, `show`                    | Assignments across courses (`--course`, `--status`); problems, points, own scores and the `<assignmentId>/<letter>` to open each                                           |
| `nojv problems list`, `show`, `bookmark`           | Browse (`--query`, `--difficulty`, `--status`, `--tags`) or, with `--mine`, the problems you can edit; read; bookmark or `--remove`                                        |
| `nojv open`                                        | Create a problem workspace directory                                                                                                                                       |
| `nojv test`                                        | Judge the workspace locally on its samples and `tests/*.in`, with the problem's checker or interactor                                                                      |
| `nojv problems check`                              | Judge a problem directory's reference solutions locally (with its checker or interactor)                                                                                   |
| `nojv problems reference`                          | Submit a reference solution to the server; an accepted one is required before `nojv problems publish`                                                                      |
| `nojv submit`, `nojv status`                       | Submit the workspace and wait for the verdict; best score and attempts for the workspace                                                                                   |
| `nojv submissions list`, `show`, `source`          | Own submissions, or staff: every submission in `--assignment`, `--exam` or `--contest`; one result (`--wait`); download the source                                         |
| `nojv notifications list`, `read`, `clear`         | List; mark one or `--all` read; delete one, or every read one with `--read`                                                                                                |
| `nojv courses …` (staff)                           | Create, copy, update, archive, delete; `members list\|add\|role\|rename\|remove`; `announcements list\|create\|update\|delete`; `analytics`; `problems list\|add\|remove`  |
| `nojv assignments …` (staff)                       | Create, update, problems, extend, publish, unpublish, delete, matrix ([Assignments — CLI](assignments.md#cli))                                                             |
| `nojv grades`, `overrides …`, `feedback …`         | Gradebook (`--out` writes CSV); score overrides and written feedback: `list`, `set`, `clear`                                                                               |
| `nojv rejudges …`                                  | Start (one submission, or a problem in a context), list, watch, cancel                                                                                                     |
| `nojv problems …` (authoring)                      | Create, update, delete, publish, fork, pull, push, `testcases`, `checker`, `interactor`, `advanced`, `workspace`, `images` ([Problem authoring](problem-authoring.md#cli)) |
| `nojv contests …`                                  | List, show, register, unregister, scoreboard, problems; organisers create, update, publish, delete                                                                         |
| `nojv clarifications …`                            | List, ask; staff answer, dismiss, delete                                                                                                                                   |
| `nojv exams …`                                     | List; course staff show, create, update, publish, delete, problems, roster, network, proctor, violations, reset-ip, release, results                                       |
| `nojv posts …`, `nojv comments …`                  | Problem discussions and editorials: list, show, create, update, delete, vote, report; comment                                                                              |
| `nojv plagiarism …`                                | Staff: run, status, pairs, compare, flag, unflag                                                                                                                           |
| `nojv update`                                      | Install the latest published `nojv` with npm; `--check` only reports                                                                                                       |
| Global: `--json`, `--profile`, `--url`, `-h`, `-v` | Machine output, credential profile, server, help, version                                                                                                                  |

`nojv --help` lists every command and `nojv <command> --help` its usage and options; a group name alone (`nojv courses members`) lists that group's commands. Usage lines name an ID after its kind (`<courseId>`, `<assignmentId>`, `<examId>`, `<contestId>`, `<postId>`, `<submissionId>`); `<problem>` takes the problem forms under [Course staff and authoring](#course-staff-and-authoring) and `<username>` a username.

Not in the CLI, each for the reason recorded in UI-25: taking an exam, taking part in a running contest or a virtual contest (integrity), viewing or regenerating temporary exam passwords (a leaked one signs in as a candidate), `/admin` (credentials never carry admin elevation), and account security including creating or revoking CLI credentials (step-up). Also web-only: exporting an activity's submissions as an archive (the CLI client would hold the whole archive in memory; `nojv submissions list` with `nojv submissions source` covers it), test runs of an Advanced problem and its registry push credentials, reading a single test case (`nojv problems testcases download` gives them all), converting an existing problem to Advanced, and promoting a course member to teacher (only a platform admin may, and credentials never act as admin).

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

### Requests with a credential

- Every CLI request sends `X-NOJV-Client: cli/<version>`. A program calling the API directly sends its own `<name>/<version>`.
- Given a bearer credential, when the operation is not marked `cli` in the contract (or is not a contract operation), then the server answers 403 `credential_not_accepted`.
- Given a bearer credential without a valid `X-NOJV-Client` header, then 400 `client_required`; given `cli` below `MIN_CLIENT_VERSION`, then 426 `upgrade_required` with `minimumVersion`.
- Given an unknown, revoked or expired credential, or a disabled owner, then 401 with `WWW-Authenticate: Bearer`. Bearer attempts are limited per IP before the credential lookup.
- Given an admin's credential, then the request acts with teacher permissions; admin mode is never available through a credential.
- Given an anonymous device-flow request, then a valid `X-NOJV-Client` header satisfies the CSRF custom-header requirement in place of `X-Requested-With: fetch`; a foreign `Origin` is still refused.
- Errors are `application/problem+json` with `type`, `title`, `status`, `detail` and a stable `code`; validation errors are 400 `invalid_request` with `issues`; a 429 carries `Retry-After`.
- Contract reads and device-flow calls share the 300 per minute API limit; writes share the 10 per minute write limit, keyed by user.
- Given a successful credential request, then the credential's last use, IP and client string are recorded for the account page.

### Exams and contests

- Given the owner has an active session in a page-locked exam, when any credential request arrives, then 403 `exam_cli_forbidden`.
- Given a credential request that submits in an exam context, or lists the caller's own submissions for one, then 403 `exam_cli_forbidden`. Course staff list every submission of an exam with `nojv submissions list --exam <examId>`.
- Given a virtual-contest context, or a contest the caller does not manage between its start and end, then 403 `contest_cli_forbidden`. After the contest ends, submitting and reading work; contest managers are never blocked.
- Given a contest the caller does not manage, then reading one of its problems (`problems.get` with `contestId`) follows the same running-contest block; contest detail, the problem list and the scoreboard stay readable, and `nojv contests problems` shows the caller's status per problem after the contest ends.
- Given a credential request for an exam's management operations by anyone other than its course staff, then 403 `exam_cli_forbidden`. Students see only exam times and status in `nojv exams list`. Exam detail exposes whether exam passwords are enabled, never a password.
- Given an exam clarification, then a credential can never ask one, and reads it only when the caller may see question authors (staff); contest clarifications follow the running-contest block.

### Workspace and submission

- Given `nojv open <problem>`, `nojv open <assignmentId>/<letter>` or `nojv open <letter> --assignment <assignmentId>` (a problem ID or display ID also works in place of the letter), then the CLI creates a directory, `--out <dir>` or else named after the problem or the assignment and letter (Unicode letters kept), with `README.md` (the statement), `samples/<n>.in` and `.out`, the source file with starter code for `--language` (default `cpp` when allowed, else the first allowed language), and `.nojv/workspace.json` recording the server, problem, context, judge type, language, source file, comparison options, limits and samples. It prints the directory and its context: `practice: not counted toward any assignment` for a bare problem, or the assignment title. A multi-file problem writes its workspace files inside the directory only and records them (`workspaceFiles`) with the editable ones. An Advanced (`special_env`) problem creates its required paths as empty files and directories and records them (`requiredPaths`); the language is `--language`, else the first required file extension that names a language, else `cpp`.
- Given an existing workspace, then `nojv open` refuses with exit 2 (`workspace_exists`) unless `--force` is given; `--force` rewrites the statement and samples and keeps existing source files.
- Given a language the assignment does not allow, then `nojv open` exits 2. On a multi-file problem the languages are those with editable starter files; a multi-file problem without any exits 1 (`no_workspace_files`).
- Given `nojv submit` inside a workspace, then the CLI submits the source file (`[<file>]`, relative to the current directory, replaces it), every editable file of a multi-file problem, or every required file of an Advanced problem (each file under a required directory included; a `<file>` argument exits 2), in the workspace's context, prints the submission ID and waits up to `--timeout` seconds (default 300) for the verdict; `--no-wait` returns after the submission is accepted. `nojv submissions show --wait` waits the same way. A result that is not accepted prints a per-case table and the feedback.
- Given `nojv submit` outside a workspace, then it exits 2 (`no_workspace`); a `.nojv/workspace.json` that is not valid exits 2 (`workspace_invalid`). A workspace file path that leaves the directory is refused (`source_outside_workspace`), as is a `--out` path that leaves its directory (`unsafe_path`).
- Given `nojv status` in an assignment workspace, then it prints the problem's points, best score, attempts and the assignment deadline; elsewhere it derives best score and count from the user's submissions.

### Local judging

- Given `nojv test` in an Advanced workspace, then it exits 2 (`advanced_test_web_only`); Advanced test runs are web-only.
- Given `nojv test` in any other workspace, then the CLI compiles the source with every other file the workspace records (`--file`, relative to the current directory, and `--language` test another file alone) and runs the recorded samples plus every `tests/<name>.in` (compared with `<name>.out` when present) (`--case` picks one), under the workspace's time and memory limits, prints a per-case table and exits 1 unless all pass. No case exits 2 (`no_testcases`).
- Given a checker or interactive problem, then `nojv test` fetches the judge program through the problem's context (a signed-in request) and judges with it, as browser Test does. Given a standard problem, then output is compared token by token with the problem's comparison options (case sensitivity and float tolerance) that `nojv open` recorded. The full Test contract is in [Problem Test — CLI](problem-test.md#cli).
- Given `nojv problems reference <problem> <file...>`, then the CLI submits the file (one file as source code, several as a multi-file workspace) as the problem's reference solution in `--language`, else the language of the first file's extension, waits for the verdict and prints it; an accepted reference is what `nojv problems publish` requires.
- Given `nojv problems check [dir]`, then the CLI compiles the reference solutions in `solutions/` (or `--solution`, repeatable), and the checker or interactor when present, runs them against the directory's cases with `--time-limit` (100–30000 ms, default 1000) and `--memory-limit` (16–1024 MB, default 256), and reports each solution's verdict, exiting 1 unless every solution is accepted. No solution exits 2 (`no_solutions`); a judge program that does not compile exits 1.
- Given the first local run, then the CLI installs the pinned `@wasm-oj/server` and toolchain packages into its cache directory (`NOJV_CACHE_DIR`, `%LOCALAPPDATA%\nojv\cache` or `$XDG_CACHE_HOME/nojv`) with `npm install --ignore-scripts`, and builds the native runtime with `cargo`, which needs Rust; `NOJV_WASM_OJ_RUNTIME_DIR` points at a prebuilt runtime instead. Nothing runs on the server.
- Given Node.js older than 24.18, when a local judging command runs, then it exits 1 (`node_too_old`) and points to `nojv submit`; every other command runs on Node.js 20.12.
- Checkers and interactors follow the DOMjudge validator protocol: exit 42 accepts, 43 is a wrong answer, and `teammessage.txt` in the feedback directory is shown to the student; Python scripts get `judge_input`, `judge_answer`, `team_output`, `accept()`, `wrong()` and `judge_log()` ([Judge Pipeline — Check](../architecture/JUDGE_PIPELINE.md#check), JDG-03).

### Course staff and authoring

- Times (`--opens`, `--due`, `--closes`, `--starts`, `--ends`, `--freeze-at`, `--since`, `--until`, `--expires`) take `YYYY-MM-DD`, `YYYY-MM-DD HH:MM[:SS]` in local time, or ISO 8601 with `Z` or an offset. A date alone is 00:00, or 23:59 for `--due`, `--ends` and `--closes`. Anything else, including an impossible date, exits 2 with an example. `courses copy --starts` is a plain date.
- Problems of an activity are given as a repeated `--problem <problem>[:<points>]`, in order, where `<problem>` is a problem ID or `<assignmentId>/<letter>`. Assignments default to 100 points, exams require points, and contests accept points (at least 1) only with `--scoring weighted_count`. `create` takes the initial list; afterwards `nojv assignments problems`, `nojv contests problems` and `nojv exams problems` without `--problem` list the problems and with it replace them, so no `update` command changes problems. Allowed languages are `--languages <lang,...>`; publishing an assignment needs them.
- The problem argument of commands that take a context (`--assignment`, `--exam` or `--contest`: grading, rejudges, plagiarism, clarifications, submissions) accepts a problem ID, `<assignmentId>/<letter>`, or a letter or display ID inside that context; elsewhere `<problem>` is a problem ID or `<assignmentId>/<letter>`. Students are given by username.
- `nojv overrides set` takes `--score` on the problem's raw scale (0 to its raw maximum; the server answers 400 outside it) and prints the resulting activity points. `nojv grades --out <file>` writes the gradebook CSV; a student sees their own row.
- `nojv problems pull <problem> --out <dir>` writes the problem bundle, including `subtasks.json`; `nojv problems push [<dir>] --yes` replaces test cases, subtasks, workspace, checker and interactor from it, and without `subtasks.json` puts every case in one subtask of weight 1 ([Problem authoring](problem-authoring.md#acceptance-criteria)). `nojv problems advanced get|set|scaffold` read and set an Advanced draft's digest-pinned images; publishing it still needs an accepted test run in the browser.
- Given `nojv problems create` with field flags and a later edit fails, then the draft stays, stderr names it and the error carries `draftId` (`create_incomplete` when the failure is not an API error).

### Output, exit codes and updates

- Given `--json`, then stdout holds exactly one JSON document: the command result, or `{ "error": { ... } }` with the server's problem details and `retryAfterSec`. Progress messages go to stderr. No command prompts. Only `auth login --with-token` and a file option given `-` (`--file -`, `--body-file -`, `--comment-file -`) read stdin.
- Given a command that deletes data, `problems push` or `exams release` without `--yes`, then nothing changes, human mode prints `Would <action>. Run again with --yes to do it.`, and the result carries `"dryRun": true`; for example `nojv notifications clear --read` returns `{ "deleted": false, "dryRun": true }`.
- Given an unknown command, an unknown or misplaced option, a missing value, an extra argument, or an update with nothing to change, then the CLI exits 2 (`invalid_usage`) with the usage line. In human mode each API validation issue prints on its own line.
- Exit codes: `0` success; `1` other errors, including `network_error` when the server cannot be reached; `2` invalid usage, a missing file (`file_missing`), HTTP 400 or 422; `3` not signed in, HTTP 401 or 403, denied or expired sign-in; `4` HTTP 429, including submission cooldowns and daily attempt limits.
- Given stderr is a terminal and neither `CI` nor `NOJV_NO_UPDATE_CHECK` is set, then after a command the CLI checks the npm registry at most once a day (stamp in the cache directory, 1.5-second timeout, silent on failure) and prints a notice when a newer version exists. `nojv update` installs it with `npm install --global`.

### Package

- The package installs the `nojv` binary and exports no library.
- It runs on Node.js 20.12 or later; local judging (`nojv test`, `nojv problems check`) needs Node.js 24.18 or later.
- It bundles `@nojv/core`: the contract from `@nojv/core/api`, and shared enums, schemas and local-judging helpers from the root entry. It has no other workspace dependency and does not publish `@nojv/core` (ENG-10).

## Test ownership

- Unit: contract operation lookup and the credential flag, client header parsing and version comparison, CSRF bypass rules, the committed OpenAPI document equal to the generated one.
- Unit (`tests/unit/cli/`): option and local-time parsing; server, profile and credential resolution, `confirm` dry runs and the JSON error body; table alignment; workspace path containment, including `problems pull`, `submissions source` and `plagiarism compare` refusing paths outside `--out`; local judging case discovery, engine, report and runtime installation. `dispatcher.test.ts` runs `src/cli.ts` for help, version, group listings, exit codes and API error output, and `judge-test-command.test.ts` runs the `nojv test` command in temporary workspaces with a stubbed server.
- Integration (`tests/integration/http/cli-api.test.ts`): `/api/me` with a credential and recorded client, `client_required`, `upgrade_required`, `credential_not_accepted`, 401 challenge, problem details, the exam and running-contest blocks, device approval and single-use exchange. `cli-authoring`, `cli-contests`, `cli-courses`, `cli-exams` and `cli-posts` cover those operations through the CLI's typed client with a credential; `cli-posts` also runs the posts and plagiarism command handlers in process.
- Integration (`tests/integration/http/cli-binary.test.ts`): runs the built `packages/cli/dist/cli.mjs` with `--json` against the API served in process: a read, `open` → `submit` → `status`, a second submit exiting 4 (`submit_cooldown`), `courses members remove` refused for a student (exit 3), previewed without `--yes` and applied with it, and exits 2, 3 and 1 for invalid usage, missing or unknown credentials and a missing problem. It needs `pnpm --filter nojv build` first.
- Release workflow: build, `--version` and `--help` smoke test and a dry-run publish on PRs that touch the package ([CLI release](../runbooks/cli-release.md)).
