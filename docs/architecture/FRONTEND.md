# Frontend Surface

`apps/web` is the SvelteKit app (SSR + hydration, adapter-node) that serves every page and the `/api/**` endpoints. Routes are thin transport: they authenticate, validate, and call `@nojv/application`. This doc maps route groups, gates, the request pipeline, runtime boundaries and shared UI contracts. Visual rules live in [Design Rules](DESIGN.md); per-feature behavior lives in [feature specs](../features/).

## Key code

- `apps/web/src/hooks.server.ts` — request pipeline (auth, CSRF, gates, locale)
- `apps/web/src/lib/server/auth.ts` — `requireAuth`, `requireApiAuth`, `requirePlatformRole`, course-role helpers
- `apps/web/src/lib/server/shared/` — `api-handler.ts`, `action-handlers.ts`, `load-wrapper.ts`, `rate-limiter.ts`, `client-ip.ts`, SSE hub
- `apps/web/src/lib/server/hooks/` — `request-security.ts` (CSRF, security headers), `route-paths.ts`
- `apps/web/src/lib/server/exam-lock.ts`, `step-up.ts`, `problem-solve.ts`, `domain-orchestration.ts`
- `apps/web/src/lib/server/api/` — contract router, procedure middleware, generated OpenAPI document
- `apps/web/src/lib/services/` — typed API client (`api.ts`), client submission tracker, draft sync, browser-local run, judge-program preparation
- `apps/web/src/lib/stores/` — toast, SSE, notifications, clarifications, theme, code drafts
- `apps/web/src/lib/components/{primitives,features/<domain>}/` — domain-agnostic vs domain UI
- `apps/web/vite.config.ts` — CSP, CSRF origin setting; `apps/web/messages/{en,zh-TW}.json` — UI strings

## Framework configuration

SvelteKit v3 and adapter-node v6 are configured in `apps/web/vite.config.ts`.
Internal imports use the native `#lib/*` package imports with explicit extensions.
`src/env.ts` declares runtime environment exports; the existing server Zod schema
validates private settings. Navigation uses `refreshAll`, `reset` and `replace`;
unknown return destinations use full browser navigation. Same-page enhanced actions
use `update({ navigate: false })` so named actions preserve the selected query tab
and filters. Expected framework errors
retain their safe status/message, while unexpected server errors are sanitized.

The Helm web deployment sets `PROTOCOL_HEADER=x-forwarded-proto`; the trusted
TLS-terminating proxy must overwrite that header and preserve Host. The image has
no build-time origin, so one artifact can run at each environment's public address.

## Route groups

Each context root enforces its gate in its layout so child routes cannot skip it (see WEB-01).

| Group / layout                             | Gate                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| root `+layout`                             | Exposes `session` and `user`; mounts `ToastProvider`, analytics                                                    |
| `(app)/+layout.server.ts`                  | Session required, else 302 `/signin`; returns user, `adminAccessActive`, draft cipher key, editor-language cookie  |
| `(app)/admin/+layout.server.ts`            | Effective role `admin` (admin mode active), else 403                                                               |
| `(app)/courses/[courseId]/+layout`         | Course staff or active member, else 403                                                                            |
| `(app)/assignments/[assignmentId]/+layout` | Course staff or active member of the owning course, else 403; drafts 404 to members (WEB-10)                       |
| `(app)/exams/[examId]/+layout`             | Course staff, or a member passing the exam proctoring gate; non-members 403 (WEB-10)                               |
| `(app)/contests/[contestId]/+layout`       | Proctoring gate; unpublished contests 404 unless the actor can manage them                                         |
| `(app)/plagiarism/pairs/[pairId]`          | Assignment or exam pair: course staff, else 403 (non-members "not a member", WEB-10); contest pair: organizers     |
| `(auth)`, `(public)`                       | No session required; `(public)` pages that need a user check it in their own loader                                |
| `api/**`                                   | Each handler calls `requireApiAuth` (401 no session, 403 no username) unless it is a public system or storage path |
| `docs`, `docs/internal`                    | Scalar renderers for the OpenAPI documents                                                                         |

Course-scoped API handlers below the layouts (code drafts, clarifications, plagiarism, context submission history and export) follow the same order: a missing context is 404, a non-member of the owning course gets 403 `"You are not a member of this course."`, and only members reach visibility checks and staff-only 403s (WEB-10).

Effective platform role: a stored `admin` acts as `student` until admin mode is active for the session (`resolveEffectivePlatformRole`, SEC-05). With admin mode active, the header's Courses / Assignments / Exams / Contests links point to `/admin/*` global lists, and the four personal list routes redirect there (WEB-08). Assignments and Exams nav items show only for students and admins in admin mode.

## Page routes

Solve pages all render `ProblemSolveView` via `loadProblemSolveData` in `lib/server/problem-solve.ts`; the loader scopes submissions to user + context + problem (WEB-01).

| Route                                              | Notes                                                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                                                | Public home: announcements, and visible assessments for signed-in users (UI-20)                                                                  |
| `/dashboard`                                       | Ability overview: stats, heatmap, streak, trend, distributions; `WelcomeGuide` when no submissions (UI-19)                                       |
| `/problems`                                        | List with filters and Public / My / All tabs; staff can fork published public problems                                                           |
| `/problems/[problemId]`                            | Practice workspace; left panel Description / Submissions / Discussions / Editorials (UI-05, UI-06)                                               |
| `/problems/[problemId]/edit`                       | Problem editor (section rail: Basic, Workspace for multi-file, Testcase with ZIP upload/download, Judge, Reference solution)                     |
| `/submissions`                                     | Submission history (numbered pages); `/admin/submissions` 308-redirects here                                                                     |
| `/submissions/[submissionId]`                      | Verdict, subtask tree, source; staff review and student self-view                                                                                |
| `/courses`                                         | Enrolled / Managing tabs; effective admins redirect to `/admin/courses`                                                                          |
| `/courses/new`                                     | Teacher / admin                                                                                                                                  |
| `/courses/new/from/[courseId]`                     | Teacher / admin: new-term schedule preview ([copy contract](../features/copy-course.md))                                                         |
| `/courses/[courseId]`                              | Course home; sub-pages `settings`, `members`, `analytics`, `grades`, `problems`, `assignments[/new]`, `exams[/new]`; read-only when archived     |
| `/courses/[courseId]/problems`                     | Course problem library (add from personal private or public problems)                                                                            |
| `/courses/[courseId]/grades`                       | Gradebook: staff see all students + CSV export; students see their own row                                                                       |
| `/assignments`                                     | Cross-course list (All / Open / Upcoming / Closed)                                                                                               |
| `/assignments/[assignmentId]`                      | Detail; managers get `AssessmentManageTabs`                                                                                                      |
| `/assignments/[assignmentId]/problems/[problemId]` | Solve; after close redirects to `/problems/[problemId]?ended=assignment`; archived course 403                                                    |
| `/exams`                                           | Cross-course list (All / Running / Upcoming / Ended)                                                                                             |
| `/exams/[examId]`                                  | Student: Start exam creates the `ActiveExamSession`, then the problem list and hand-in; managers get `AssessmentManageTabs`                      |
| `/exams/[examId]/problems/[problemId]`             | Requires an active exam session; managers get a preview; after end redirects to `?ended=exam` practice                                           |
| `/contests`                                        | List and invite-code join                                                                                                                        |
| `/contests/new`                                    | Teacher / admin                                                                                                                                  |
| `/contests/[contestId]`                            | Join (before or during) then Enter; managers get `AssessmentManageTabs` (no score overrides)                                                     |
| `/contests/[contestId]/problems/[problemId]`       | Non-managers: before start or not joined → contest page; after end → `/problems/[problemId]`; problem not in contest → 404                       |
| `/contests/[contestId]/scoreboard`                 | ICPC / IOI; refreshes on `scoreboard/stream` SSE (1.5 s debounce) and every 30 s while visible; frozen snapshot during freeze                    |
| `/contests/[contestId]/upsolve`                    | Post-contest per-problem solve status                                                                                                            |
| `/contests/[contestId]/virtual`                    | Time-shifted virtual run of an ended contest; solve at `virtual/problems/[problemId]`                                                            |
| `/plagiarism/pairs/[pairId]`                       | Monaco diff for a flagged pair (encoded composite id)                                                                                            |
| `/admin`                                           | Admin dashboard; sub-pages `announcements`, `reports`, `audit`, `users`, `registry`, and global `courses` / `assignments` / `exams` / `contests` |
| `/admin/registry`                                  | Browse and delete teacher judge images in the self-hosted registry (OPS-10)                                                                      |
| `/settings`                                        | Security mailbox, sign-in factors, school verification, connections, notifications, tour replay, account deletion; `/account` 301s here          |
| `/account/cli`                                     | CLI sign-ins: one row per device, sign-out, pasted-token creation; every mutation needs fresh step-up (SEC-08); `verify` also serves admin mode  |
| `/device`                                          | Approve or deny a `nojv auth login` browser sign-in by its user code (RFC 8628); fresh step-up when the account has a factor                     |
| `/account/change-password`                         | Credential-password accounts; forced when `mustChangePassword`                                                                                   |
| `/signin`                                          | GitHub / Google OAuth and exam username/password                                                                                                 |
| `/admin-signin`                                    | Admin password flow; super admins continue through password setup/recovery and TOTP or passkey                                                   |
| `/complete-profile`                                | Choose a username; school-ID formats are reserved (SEC-03)                                                                                       |
| `/verify-school`                                   | Confirm school-email verification; username becomes the student ID                                                                               |
| `/users/[id]`                                      | Public profile, opt-in via `User.profilePublic`; hidden profiles 404 except to owner and admins (WEB-07)                                         |
| `/about`                                           | Project description and contributors (UI-21)                                                                                                     |
| `/legal/privacy`                                   | Privacy policy; `/legal/terms` is the terms of service                                                                                           |
| `/environment`                                     | Judge environment from `judgeEnvironment` in `@nojv/core`                                                                                        |
| `/verdicts`                                        | Submission verdict guide with debugging steps and a worked example                                                                               |
| `/guides/advanced-mode`                            | Advanced Mode authoring guide                                                                                                                    |
| `/docs`                                            | nojv CLI guide (install, sign-in, commands, direct API calls); `/docs/api` renders the HTTP API reference; `/docs/internal` redirects there      |

The static sitemap lists public guides and reference pages. The crawler rules in `apps/web/static/robots.txt` discourage crawling API operations while allowing the OpenAPI document used by `/docs/api` and images served under `/api/storage/` and `/api/images/`. API handlers enforce access independently.

## API routes

The HTTP API is defined by the oRPC contract in `@nojv/core/api` and served by `routes/api/[...rest]` (ENG-05); the few routes outside it remain plain `+server.ts` files. `/api/openapi.json` merges the generated contract document with the hand-written entries for those routes and `/docs/api` renders it. `tests/unit/openapi-contract.test.ts` fails when the committed `packages/core/openapi.json` drifts from the contract, when a route is undocumented or when a documented path has no handler. Business rules for each endpoint live in the owning `@nojv/application` domain.

| Family                                     | Notes                                                                                                                                                                                                                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/auth/[...path]`                      | better-auth catch-all; auth and sign-in rate limits applied in the hook                                                                                                                                                                                                                 |
| `/api/livez`                               | Process probe; with `/api/readyz` (Postgres + Redis) and `/api/release` bypasses the pipeline (OPS-15)                                                                                                                                                                                  |
| `/api/admin/healthz`                       | Admin-only per-subsystem detail                                                                                                                                                                                                                                                         |
| `/api/submissions`                         | Contract: POST create (202 + `Location`), GET own cursor list, `history` paged table, `[id]`, `[id]/source`, `status`, `pending`; streamed route: `export`                                                                                                                              |
| `/api/rejudges`                            | Contract: POST one submission or a batch (202 + `Location`), GET active batches; `[workflowId]` progress, `[workflowId]/cancellation`                                                                                                                                                   |
| `/api/drafts`                              | Contract: server code drafts, GET list and PUT save, on their own rate limit (WEB-05)                                                                                                                                                                                                   |
| `/api/problems`                            | List / create, `editable` (own and co-edited, drafts included); `[id]` delete, bundle, checker, interactor, testcases + ZIP, images, posts, fork, bookmark, judge-program                                                                                                               |
| `/api/problems/advanced-scaffold`          | Contract: Advanced Mode starter ZIP                                                                                                                                                                                                                                                     |
| `/api/posts/[id]`                          | Posts, votes, comments, reports; `/api/comments/[id]` delete and reports                                                                                                                                                                                                                |
| `/api/clarifications`                      | List / create; `[id]` answer, dismiss, delete; `[id]/replies`                                                                                                                                                                                                                           |
| `/api/overrides`                           | Contract: score overrides list, create, `[id]` patch and delete; `/api/feedback` list, PUT, `[id]` delete (writes gated post-close)                                                                                                                                                     |
| `/api/exams`                               | Contract: list (times and status only), create (201 + `Location`); `[examId]` staff detail, PATCH settings, problems and publish, DELETE draft; `[examId]/candidates`, `ip-violations`, `results`; DELETE `ip-bindings/[userId]` and `sessions/[userId]`; POST `[examId]/entry-attempt` |
| `/api/contests`                            | Contract: list, create (201); `[id]` read, edit or publish (PATCH), delete draft; `[id]/registration`, `[id]/upsolve`, `[id]/scoreboard` (DAT-11)                                                                                                                                       |
| `/api/plagiarism/[contextId]/reports`      | Contract, staff only: report with pairs and flags, POST runs detection (202); `sources/[userId]/[problemId]`; `/api/plagiarism-flags` flag (201) and `[id]` unflag                                                                                                                      |
| `/api/problems/[id]/workspace`             | Contract authoring: also `judge-config`, `advanced-config` (GET, PUT), `checker`, `interactor`, `testcase-sets`, `testcases/[testcaseId]` (browser session only), `testcase-archive`, `images`, `bundle`                                                                                |
| `/api/courses`                             | Contract: list, create, `[courseId]` get, patch (settings, archive), delete; `rollover`, `copies`, `announcements` (cursor list), `members`, `analytics`, `problems`, `grades`, `grades.csv`                                                                                            |
| `/api/assignments`                         | Contract: list, create, `[assignmentId]` get, patch (schedule, problems, publish or revert), delete draft; `matrix`                                                                                                                                                                     |
| `/api/notifications`                       | Contract: cursor list with unread count, mark all read, delete read; `[id]`                                                                                                                                                                                                             |
| `/api/me`                                  | Contract: the signed-in user, for `nojv auth whoami`                                                                                                                                                                                                                                    |
| `/api/device-authorizations`               | Contract: RFC 8628 device code start and `token` exchange for `nojv auth login`                                                                                                                                                                                                         |
| `/api/events/stream`                       | SSE per user                                                                                                                                                                                                                                                                            |
| `/api/images/proxy`                        | SSRF-safe third-party Markdown and avatar image proxy (SEC-11)                                                                                                                                                                                                                          |
| `/api/uploads/image`                       | Contract: generic image upload (201 + `Location`); `/api/account/avatar` PUT and DELETE, `/api/account/onboarding-tour`, `/api/api-token-access`, `/api/admin-mode`                                                                                                                     |
| `/api/storage/avatars/[userId]/[filename]` | Object-storage reads (also `problem-images`, `user-content-images`)                                                                                                                                                                                                                     |
| `/api/admin-mode`                          | Enter / exit admin mode (may return `verificationRequired`)                                                                                                                                                                                                                             |
| `/api/api-token-access`                    | Whether the CLI sign-ins page needs factor setup or step-up                                                                                                                                                                                                                             |
| `/api/account/onboarding-tour`             | Claim the one-time onboarding tour (UI-22)                                                                                                                                                                                                                                              |
| `/api/registry/token`                      | Docker registry token endpoint (Basic credentials, not cookies)                                                                                                                                                                                                                         |

## Request pipeline

`handle` in `hooks.server.ts` runs in this order; importing `#lib/server/otel` must stay first.

1. Assign `x-request-id` (valid incoming id or UUID). Reject a parsed pathname starting with `//` with 400 before authentication or route resolution (SEC-16). `/api/livez`, `/api/readyz`, `/api/release` resolve immediately.
2. Strip a `/zh-TW` path prefix for path-based checks.
3. Bearer CLI credential: only contract operations with `credentials: true` (else 403 `credential_not_accepted`), only with a valid `X-NOJV-Client` header (else 400 `client_required`) at or above `MIN_CLIENT_VERSION` or the unreleased `0.0.0` (else 426 `upgrade_required`) (SEC-07).
4. CSRF (`enforceCsrf`): for non-GET/HEAD/OPTIONS, form content types must be same-origin (Origin required); `/api/**` additionally rejects a foreign Origin and, outside `/api/auth`, requires `X-Requested-With: fetch` (the typed client `api` sets it). Credential-authenticated requests and `/api/registry/token` are exempt. SvelteKit's own origin check is disabled in `vite.config.ts` for the registry endpoint.
5. `/api/auth/**`: auth rate limit; password and exam-password sign-in limits; then resolve.
6. Load the session; exam-password sessions cannot manage account security.
7. Consume step-up handoff; disabled accounts are signed out (`/signin?error=account-disabled`); users without a username go to `/complete-profile`.
8. Super-admin session age limit, forced password change, admin-mode resolution, and super-admin verification (`/admin-signin`).
9. Exam gate: with an active exam session, the proctoring gate runs (fail closed with 503). With page lock, disallowed API calls are 403 and other pages record `visibility_lost` and 307 to the exam (ASM-19, ASM-20).
10. Paraglide middleware, then resolve; security headers are set on every response.

Security headers, CSP and exam rules are specified in [Security Requirements](../operations/SECURITY.md). Rate-limit keys and limits are in [Redis Architecture](REDIS.md#rate-limiting).

## Runtime boundaries

### Server (`+page.server.ts`, `+layout.server.ts`, `+server.ts`)

- Auth: `requireAuth(event)` for pages (redirects), `requireApiAuth(event)` for APIs (throws `HttpError`); `requirePlatformRole(actor, ...roles)`; `getCoursePermissionRole`, `isCourseManager`, `isCourseMember`, `canCreateCourse`. Application errors and security helpers are imported from `@nojv/application` directly.
- Business logic and data access go through `@nojv/application`; `@nojv/db` is imported only for auth wiring (ENG-02).
- Workflow dispatch: routes call application orchestration functions; `lib/server/domain-orchestration.ts` binds them to `@nojv/temporal` at startup. Routes never import raw Temporal helpers.
- Wrappers: the contract middleware in `lib/server/api/procedure.ts` rate-limits and maps errors for operations; `apiHandler` / `registryTokenApiHandler` do the same for the few hand-written routes; form actions use `withAction` / `withRateLimit` / `withRateLimitActions` (WEB-02); loaders use `handleLoad` (see [Domain error handling](DESIGN.md#domain-error-handling)).
- Operation bodies are capped in `lib/server/api/handler.ts` (1 MiB default, larger per operation in `BODY_LIMITS`).
- Client IP comes only from `getClientIp(event)` (SEC-09).

### Client (`+page.svelte`)

- Editor: Monaco via `features/problem/editors/Editor.svelte` and `primitives/ui/MonacoScriptEditor.svelte`; Advanced Mode uses `AdvancedModeWorkspace.svelte`. No solving workspace below `md` (`MobileWorkspaceBlocker`, UI-13).
- Browser Test compiles and runs locally through WASM-OJ (`lib/services/browser-local-run.ts`, one engine queue for every compile, run and interaction). On checker and interactive problems the editor fetches the judge program from `/api/problems/[id]/judge-program` when it opens and builds it in the browser (`lib/services/judge-program.ts`); Test then runs the checker or interactor there too (`features/problem/editors/use-editor-run.svelte.ts`, JDG-15).
- Forms: `sveltekit-superforms` with `@nojv/core` Zod schemas, created through `appSuperForm` (`lib/utils/super-form.ts`) so a result without a form (rate limit, unexpected error) still shows the form error (WEB-02); errors inline and translated. Form actions without superforms are submitted with `<form method="POST" use:enhance>`; a submit that has no form (a confirm dialog, a per-row control) goes through `submitFormAction` / `postProblemAction` (`lib/utils/actions.ts`), which `deserialize` the result and throw the server's error unless it is `success`, since action failures arrive as HTTP 200 (PRB-08).
- API calls: browser code reaches contract operations through `api` (`lib/services/api.ts`), an oRPC `OpenAPILink` client typed from `@nojv/core/api` (ENG-05). Inputs and outputs are the contract's types, a non-2xx response throws `ApiError` with `status`, `code` and the problem body, and `apiErrorMessage(error, fallback)` picks the text to show. `AbortSignal` goes in the call options; `context: { keepalive: true }` keeps a request alive across page unload.
- Problem editor sections save only the fields they own: Basic info never sends judge config or type, sends limits only when it shows them, and sends visibility or admin consent only when the owner changes them (PRB-11); the Judge section refreshes page data after a save or script upload; the Workspace section adopts each saved payload as its persisted state and rebuilds from fresh page data when remounted, and a workspace file upload fills the editor until the next save.
- Markdown: `MarkdownRenderer` → `lib/utils/markdown.ts` (`marked` + KaTeX + DOMPurify); remote HTTPS images rewrite to `/api/images/proxy` at render time.
- Charts: ECharts, lazily imported by `primitives/charts/EChart.svelte`.
- Dates: `formatDateTime` / `formatDate` / `formatTime` in `lib/utils/datetime.ts` bind `Intl.DateTimeFormat` to the active locale; do not call bare `toLocale*`.
- Assessment schedule inputs and institutional timestamps use Taiwan time (UTC+8) on both server and browser. Localized date-time displays include the UTC offset. Personal activity heatmaps group events by the viewer’s local calendar day (WEB-06).
- The standard and advanced solving workspaces show the stored submission receipt timestamp returned by the POST. They display submission rejections inline until the next attempt. Closed-window, missing-session, and IP denials have localized explanations.
- Clock: time-window UI (exam overview status and start button, `WorkspaceTimer`, contest and virtual-contest pages, `Countdown`, `AssignmentCard`) reads `serverNow()` from `lib/utils/datetime.ts`, never `Date.now()`; live displays derive from `serverClock()`, one shared 1-second tick, instead of their own intervals. The root `+layout.ts` calls `syncServerClock` with the root layout's `serverNow` whenever that server data loads. Elapsed time uses the monotonic clock; returning to a visible page refreshes the server sample if sleep or a device clock change caused those clocks to diverge. The server still enforces every window.
- `(app)/+layout.svelte` starts the submission tracker, SSE, notifications and onboarding tours.

## Submission tracking

- `lib/services/submission-tracker.ts` lives in the `(app)` session, independent of editor instances; pending work is rediscovered via `/api/submissions/pending` after reload or reconnect.
- One scheduler polls `/api/submissions/pending` and `/api/submissions/status` (batches of at most 100 ids) every 5 s while a tracked submission is non-terminal, a rejudge is running, a live history list is mounted or a page refresh is owed; otherwise every 30 s. SSE verdicts, reconnects, `online` and tab focus wake it early. Reads time out after 10 s; failures back off to 30 s. Logout aborts and clears state.
- State is keyed by `status`, `judgeGeneration`, `updatedAt`: older responses never overwrite newer runs, and queued/running rejudges expose no stale result. Terminal summaries do not need the result blob; detailed-result reads retry separately.
- Routes carrying submission data call `depends("submission:data")`. The tracker invalidates them only when a submission differs from its last observed state (on first observation, from the state a watching page says it rendered), the pending set changes, an SSE verdict names an unseen submission, a rejudge finishes or a caller requests it; an invalidate due during navigation waits for the navigation to settle. Teacher edit drafts and grading revisions survive refresh; configuration forms ignore page-data rebinding.
- Workspace history loads cursor batches of 50 on scroll; teacher and standalone histories use numbered 50-row pages anchored to a time/id snapshot and ordered on the server by time (newest first by default) or stored `Submission.score` (`/api/submissions?sort=score&order=asc`). The snapshot fixes the row set, not the order: pending rows sort as score 0 and queued rejudges by their retained score. New rows appear behind an explicit "view latest" prompt.
- Batch rejudge dialogs recover progress for active rejudges from `GET /api/rejudges`.
- Activity management submission histories offer an Export split button: the primary action downloads one ZIP containing `submissions.csv` and source files, while its dropdown offers Records CSV and Sources ZIP separately through `GET /api/submissions/export?context=assignment|exam|contest&id=...&format=all|csv|zip`. All formats reuse the activity history management permission and export every page without UI filters or best-attempt selection. The initial time/id boundary excludes later submissions; results are read page by page, not in one transaction. CSV uses UTF-8 BOM, quoted formula-safe cells, UTC submission timestamps and raw submission scores (not activity grades). It includes submission/user/problem IDs, username/name, problem number/title, language, status, runtime milliseconds and memory KiB. ZIP preserves source paths under `userId/problemId/submissionId/`; IDs avoid collisions and map to the CSV. Empty activities produce a header-only CSV and valid empty ZIP. Submissions with no stored source pointer receive `SOURCE_UNAVAILABLE.txt` in their folder. Missing or corrupt referenced source objects abort the ZIP rather than silently omitting attempts. Downloads are private/no-store and blocked during exam confinement.
- Assignment and exam management submission histories preserve filters and sorting in the assessment URL. Opening a submission carries a return URL; the detail page accepts only a valid same-origin path for that submission's assessment, including supported locale prefixes.

## Real-time events

- `/api/events/stream`: SSE over Redis pub/sub on the user, notification, and authorized clarification (plus staff) channels — verdicts, notifications, clarification updates.
- `/contests/[contestId]/scoreboard/stream`: contest channel, used only as a refresh nudge.
- Channel names and payloads: [Redis Architecture](REDIS.md).

## Shared UI contracts

- `ProblemWorkspace.svelte` (`features/problem/layouts/`): resizable split pane (left 42% default, 20–80%, persisted, arrow-key resizable `role="separator"`); `ProblemLeftPanel` tabs; editor with bottom test/results panel.
- `AssessmentManageTabs`: Problems (default) / Submissions / Results (Grades, Plagiarism, Audit) / Proctoring (exam only: Credentials, IP records) / Clarifications when allowed / Settings, persisted in `?tab=` (UI-17). Management tabs render links so a cold page can navigate before hydration. The exam manager load reads the selected tab’s data. Grades returns the grade matrix and summary statistics; monitoring credentials and IP records load only on Proctoring.
- `MatrixView`: one grade matrix for contests, assignments and exams. Assignments and exams open `ScoreOverrideDrawer` (override + feedback lists/forms) from a cell; contests are read-only (ASM-17).
- `AuditTimeline`: merged lifecycle, override and rejudge feed on the Audit tab (contests: rejudge only).
- `ExamProctoringTab`: exam proctoring roster (sessions, IP violations, temporary passwords) with column-header filters (Bound IP when IP binding is on) and, when page lock is on, a leave-attempts sort (most first by default). `PlagiarismPairDiff`: pair diff page.
- `AssessmentHero` with `HeroStatus` and `HeroSchedule` for detail pages, `AssessmentRow` for lists; visuals in [Design Rules](DESIGN.md#assessment-surfaces).
- Table filters and sorts: `TableTextColumnFilter`, `TableSelectColumnFilter` (Bits UI menus) and `TableSortButton` (UI-12; conventions in [Design Rules](DESIGN.md#components)); filter headers stay visible on empty results; tables scroll horizontally on narrow screens.
- `ImageDropZone` for Markdown textareas (problem statement fields, announcements); `TagSelect` for problem tags.
- `Skeleton` / `SkeletonTable` for loading states.

## Internationalization

- Paraglide JS, locales `en` (base) and `zh-TW`; messages in `apps/web/messages/*.json`, compiled to `src/lib/paraglide/` (`pnpm -F @nojv/web paraglide:compile`). All UI text ships in both (UI-07).
- Locale strategy: `PARAGLIDE_LOCALE` cookie, then base locale. One site-level switcher in the header (UI-08).
- Problem statements are not localized (one `ProblemStatement` per problem). System announcements store per-locale translations; the home page loads only the `DEFAULT_LOCALE` (`zh-TW`) translation, or one other translation when an announcement lacks it.

## Accessibility

| Concern                 | Pattern                                                                                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Primitives              | Dialogs, selects, tooltips, popovers on Bits UI. Tabs are hand-rolled: the workspace left panel and `FilterTabs` (list pages and the editor bottom panel) use roving tabindex + arrow keys; manage tabs set `role="tab"` / `aria-selected` or `aria-current` with varying keyboard support |
| Form validation         | `aria-invalid` on input/button/select; error linked via `aria-describedby` with `role="alert"`                                                                                                                                                                                             |
| State                   | `aria-pressed` on toggles (locale buttons), `aria-current` on active nav                                                                                                                                                                                                                   |
| Live regions            | each toast is its own `status` / `alert`; `aria-live` for judge status; `aria-busy` on in-flight controls                                                                                                                                                                                  |
| Icon-only controls      | `aria-label`; decorative icons `aria-hidden`                                                                                                                                                                                                                                               |
| Color never sole signal | Verdicts pair color with short codes (`VerdictBadge`, `CaseResultGrid`)                                                                                                                                                                                                                    |

`svelte-check` a11y lint (`pnpm -F @nojv/web check`) fails on missing labels and roles.

### Assessment score distribution

Assignment, exam and contest grade summaries include the entire roster/participant population, including zero scores and students without submissions. Submitted counts come from matrix submission attempts, never from positive scores; manual grades do not imply submission.

The grade summary places the metrics above the distribution in one panel. Score intervals read down two columns on wider screens and one column on narrow screens.

The distribution uses ten equal-width intervals from zero to the activity maximum, independent of achieved scores. Intervals include their lower bound and exclude their upper bound, except the last interval includes the maximum and any bonus scores above it. When bonus scores exceed the activity maximum, the top label uses a `+` suffix rather than claiming an upper limit. Decimal boundaries retain their precision, including for small problem-count totals. Empty intervals remain visible; an activity with no available points has no distribution. Bars and percentages use the sum of bucket counts as their denominator and a single chart color.
