# Feature: Contests

Acceptance spec for standalone contests (`Contest`, routes `/contests/[contestId]/...`). Contests have no course binding and no proctoring (no session, page lock or IP rules; those are exam-only, ASM-01). The scoreboard is the core feature, in ICPC (`problem_count`), weighted ICPC (`weighted_count`) or IOI (`point_sum`) scoring, with a freeze window.

## Key code

- `packages/application/src/contest/mutations.ts` — `createContestRecord`, `updateContestRecord`, `publishContest`, `deleteContestDraft`, `joinContest`, `joinContestByCode`, `withdrawContestRegistration`, `ensureContestParticipation`, lifecycle steps `activateContest`, `freezeContestBoard`, `finalizeContest`
- `packages/application/src/contest/queries.ts` — `getContestDetail`, `getContestWorkspaceData`, `canAccessContest`, `findViewerContestParticipation`, `unfreezeContest`
- `packages/application/src/contest/scoring.ts` — `updateContestScores`, `getScoreboard`, `getScoreboardChart`
- `packages/application/src/scoring/` — pure builders `buildScoreboard`, `buildScoreboardChartSeries`, `computeProblemCountPenalty`
- `packages/application/src/contest/permissions.ts` — `canManageContest`, `canViewLiveContestScoreboard`
- `packages/application/src/contest/upsolve.ts`, `packages/application/src/virtual-contest/` — post-contest views
- `packages/core/src/schemas/contest.ts`; `packages/db/prisma/schema/contest.prisma` (`Contest`, `ContestProblem`, `Participation`)
- Worker: `apps/worker/src/workflows/contest-lifecycle.ts`
- Routes: `apps/web/src/routes/(app)/contests/` (list, `joinByCode`), `contests/new/`, `contests/[contestId]/` (detail, `joinContest`, manager tabs), `[contestId]/scoreboard/`, `[contestId]/problems/[problemId]/`, `[contestId]/upsolve/`, `[contestId]/virtual/`
- API and CLI: `packages/core/src/api/contract/contests.ts`, `contract/clarifications.ts`; handlers `apps/web/src/lib/server/api/router/contests.ts`, `router/clarifications.ts`; participant block `apps/web/src/lib/server/api/participant-block.ts`; commands `packages/cli/src/commands/contests.ts`
- Tests: `tests/integration/http/cli-contests.test.ts`
- Tests: `tests/unit/application/contest-permissions.test.ts`, `tests/unit/application/scoring/`, `tests/unit/application/proctoring-gate.test.ts`

## Model

- `visibility` is `draft | published`; there is no archive state. "Ended" is `endsAt < now`. `createContestRecord` inserts contests as `published` (the web form) or as a `draft` when asked (`nojv contests create --draft`); `publishContest`/`deleteContestDraft` handle `draft` rows. A draft starts no lifecycle workflow until it is published.
- A contest is public when `inviteCode` is null and private (invite-only) otherwise. The create form requires an invite code for private contests; none is generated.
- Settings: time window, `scoringMode`, `scoreboardMode` (`hidden | live | frozen`), `frozenAt`, `submitCooldownSec` (up to 3600; forms start at and require at least `SUBMIT_COOLDOWN_MIN_SEC`), `penaltyMinutesPerWrong` (0–1440, default 20), `allowedLanguages`, 1–32 problems.
- Participants are `Participation` rows with `type = contest` and status `registered` (joined) or `active` (submitted) (DAT-04).
- Management (edit, publish, delete, unfreeze, live board, plagiarism) is creator-or-admin via `canManageContest` (ASM-06). Only platform teachers and admins can create contests.
- Publishing or creating a published contest ensures the contest lifecycle workflow (activate at start, freeze at `frozenAt` in `frozen` mode, finalize at end). Changing start, end, `frozenAt` or `scoreboardMode` on a published contest replaces it.

Out of scope: proctoring, course membership gating, score overrides and feedback (ASM-17), a contest lifecycle audit log.

## Acceptance criteria

### Create and problems

- Non-teacher, non-admin actors get `ForbiddenError("Only teachers and admins can create contests.")`. An existing `id` fails with `ConflictError(\`Contest id already exists: ${id}\`)`.
- An actor-owned problem is attached directly. Another author's published public problem becomes an independent actor-owned private fork (PRB-10). Another author's private problem, the actor's unpublished private problem, or any later failure rolls back the contest and forks together.
- Every attached `multi_file` problem must have an editable `main.<ext>` for each allowed language, else `ValidationError`.
- `ContestProblem.points` is the submitted per-problem weight in `weighted_count` mode and the problem's raw total score otherwise.
- The problem list is replaced only while the contest is a draft or has not started. After the start, a `problems` payload that differs from the attached list (problem IDs in order, plus points for `weighted_count`) fails with `409 window_closed` before anything is written; resending the attached list is accepted.

### Publish and delete

- `publishContest` requires a draft (`"Only draft contests can be published."`), ≥1 problem (`"Add at least one problem before publishing."`), ≥1 language (`"Select at least one allowed language before publishing."`), `startsAt < endsAt` and `endsAt > now` (`"End time must be in the future."`).
- The settings tab's Publish button saves the submitted settings first, then publishes; a failed save publishes nothing.
- `deleteContestDraft` deletes only drafts (409 `"Only draft contests can be deleted."`) and cancels lifecycle work.

### Update

- Non-owner, non-admin: `ForbiddenError("You do not have permission to edit this contest.")`.
- The effective window must keep `endsAt > startsAt`.

### Visibility and detail

- A draft contest is `NotFoundError` for non-managers; managers can open it. `/contests` lists a manager's drafts in their own Draft group, between upcoming and ended.
- A private contest is `NotFoundError` for non-managers without a participation row (ASM-07).
- Before `startsAt`, non-managers get `problemsHidden: true` and `problems: null`; managers always see problems. The scoreboard page redirects non-managers to the detail page before start.
- `scoreboardMode: hidden` returns `entries: []` to non-managers.

### Joining

- Public contest: `?/joinContest` → `joinContest` upserts a `registered` participation before or during the contest. A contest with an invite code rejects it unless the matching code is given (`403 invite_code_required`, `"This contest requires an invite code to join."`); at or after `endsAt`, `"Contest has ended."`. Joining again returns the existing participation.
- `withdrawContestRegistration` deletes a `registered` participation before `startsAt`; withdrawing without one is a no-op, and after the start it fails with `409 window_closed`.
- Private contest: `joinByCode` with a matching published contest's code registers the user and redirects to `/contests/[contestId]`. An empty code fails 400 (`contestsList_codeErrorEmpty`); an unknown code fails 404 (`contestsList_codeErrorInvalid`).
- The detail CTA is "Join contest" for non-managers who have not joined an upcoming or running contest, and "Enter contest" otherwise; `hasJoined` is any participation row.

### Participation and submitting

- `ensureContestParticipation` rejects before `startsAt` (`"Contest has not started yet."`) and at or after `endsAt` (`"Contest has ended."`). A non-manager without a participation row gets `"You must join the contest before submitting."`; managers and admins are exempt and auto-joined.
- On submit the participation is upserted to `active` with a composite-key upsert, so concurrent first submits converge on one row.
- Contest code drafts need a participation row and a running contest; managers and admins are exempt (WEB-05).
- Test loads a contest problem's checker or interactor for participants while the published contest runs and for managers while it is published; outside that the problem's practice view rules decide (JDG-15).
- The contest problem route redirects non-managers before start to `/contests/[id]` for every problem id, so the response does not reveal which problems are in the contest. Otherwise a problem outside the contest is 404, managers and admins included. Non-managers without participation are redirected to `/contests/[id]`; after `endsAt` non-managers are redirected to `/problems/[problemId]`.
- A non-sample submission must come at least `max(submitCooldownSec, SUBMIT_COOLDOWN_MIN_SEC)` seconds after the user's previous contest submission to the same problem; otherwise `429 submit_cooldown` with `Retry-After` and `retryAfterSec` (PRB-22). Rejected requests leave no submission and no penalty.

### Scoring

- Scores are recomputed after judging (`updateContestScores`) and are eventually consistent. Only submissions with `createdAt <= endsAt` count.
- `problem_count`: a problem is solved on its first `accepted` submission. Penalty for a solved problem = seconds from `startsAt` to first AC + wrong attempts before it × `penaltyMinutesPerWrong` × 60. Pending, `compile_error` and `system_error` submissions are never penalized (ASM-08). Score = solved count.
- `weighted_count`: as `problem_count`, but each solve is worth its `ContestProblem.points`.
- `point_sum`: per-problem best score across non-sample submissions; total = sum. `subtaskScores` stores `{ problemId: bestScore }`.
- Ranking sorts by total score descending, then total penalty ascending; equal pairs share a rank. First solves are flagged per problem.
- Contests never read score overrides. Results → Grades is read-only; any override request with a contest context fails schema validation (400) before permission checks.

### Scoreboard freeze

- The board is built from PostgreSQL on read and cached in Redis for 10 s per contest and variant (`live` or `public`), with a short build lock (DAT-11).
- Non-managers get the frozen view when `scoreboardMode === "frozen"`, or when `frozenBoard` is true and `now > frozenAt`. Submissions after `frozenAt` are hidden and marked pending. In `frozen` mode with no `frozenAt`, the cutoff is the read time.
- `freezeContestBoard` (lifecycle, `frozen` mode) sets `frozenBoard = true`; `finalizeContest` at `endsAt` sets it false. Visibility stays `published`.
- Managers always get the live view (`canSeeLive`), regardless of freeze or `hidden`.
- Unfreeze (organizer or admin) clears `frozenAt`.

### Scoreboard chart

- `getScoreboardChart(contestId, topN)` returns monotonic `{ time, score }` series from `startsAt` for the top-N entries of the same view, applying the same freeze cutoff. No entries → `series: []`.
- In `point_sum` mode every improvement in a problem's best score counts, including partial scores; the final point matches the scoreboard.

### Clarifications

Shared with assignments and exams; see [Exams — Clarifications](exams.md#clarifications).

### CLI

Students: `nojv contests list`, `show`, `register [--code]`, `unregister`, `scoreboard`, and `problems` (after the end it shows the viewer's solve status from `GET /api/contests/[id]/upsolve`). Organisers: `create` (a repeated `--problem <problem>[:<points>]`, points at least 1 and only with `--scoring weighted_count`; `--languages <lang,...>`; `--invite-code`; `--draft`), `update` (settings, `--languages`, `--scoreboard`, `--freeze-at`, `--unfreeze`), `problems <contestId> --problem ...` (replaces the problem list; without `--problem` it lists them), `publish`, `delete --yes`. `<problem>` is a problem ID or `<assignmentId>/<letter>`. Clarifications: `nojv clarifications list | ask | answer | dismiss | delete --yes` for any context. Rejudging a contest is `POST /api/rejudges`.

- A credential request from a non-manager against a running contest gets `403 contest_cli_forbidden` for reading its problems (`GET /api/problems/[id]?contestId=`), submitting to it, registering for it, and listing, reading, asking or deleting its clarifications. Managers and admins are exempt. Detail and the scoreboard stay available, and registering before the start is allowed.
- After `endsAt`, `GET /api/problems/[id]?contestId=` follows the practice-after-close rule and upsolving is a practice submission (`nojv submit` with no contest context); a contest-context submission is refused with `"Contest has ended."`.
- `GET /api/contests/[id]/scoreboard` needs a signed-in session or credential (401 otherwise) and the same access as contest detail. Before `startsAt` it returns `403 window_not_open` to non-managers, and contest problems are 404. The chart has no API operation; only the scoreboard page loads it.
- Web-only: running the contest (problem pages, submitting, asking while it runs), virtual contests, the live submissions table, plagiarism and the audit timeline.

### Audit timeline

- Managers see a read-only, newest-first list of `SubmissionRejudgeLog` rows for the contest's submissions. Contests have no lifecycle or override audit source.

### Plagiarism

- Managers get a plagiarism sub-tab reusing `AssignmentPlagiarismReport` with `diffContext = { type: "contest", id }`. See [Plagiarism](plagiarism.md).

### After the contest

- Upsolve (`/contests/[id]/upsolve`) appears only after `endsAt`: a read-only list of contest problems with the viewer's status (solved / attempted / untouched) linking to `/problems/[id]` (ASM-09).
- Virtual contests start only for ended contests, run for the original duration as `Participation` rows with `type = virtual`, and show a private board with the original final standings as ghost rows.
- Practice after close: a user with a participation row (even without submissions) can open attached problems at `/problems/[id]` via `assertProblemViewAccess`, and context-less submissions count as practice only. Users who never joined fall back to ordinary problem visibility (PRB-20).
