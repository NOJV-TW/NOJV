# Feature: Plagiarism Detection

Acceptance spec for automatic exam checks and staff-triggered Dolos similarity checks on assignments, exams and contests. Report state is stored inline on the parent row; a Temporal workflow runs Dolos in the worker with no network egress (ASM-23). Staff can mark pairs as false positives and every run leaves a trigger receipt (ASM-24).

## Key code

- `packages/application/src/plagiarism/queries.ts` — `getPlagiarismTarget`, `createPlagiarismReport`, `listSubmissionsForCheck`, `findPlagiarismReport`, `updateReportStatus`, `saveResults`, `markReportFailed`, `getPlagiarismSourceCode`
- `packages/application/src/plagiarism/flags.ts` — `buildPairKey`, `flagPair`, `unflagPair`, `listFlagsForContext`
- `packages/application/src/plagiarism/types.ts` — `SimilarityPair`, `PlagiarismResults`, `parseSimilarityPairs`
- `apps/worker/src/activities/plagiarism.ts` — `runPlagiarismCheck` (dedup, grouping, Dolos)
- `apps/worker/src/workflows/plagiarism-check.ts`; `apps/worker/src/workflows/activity-options.ts` (`PLAGIARISM_ACTIVITY`)
- `packages/temporal/src/dispatch.ts` — `dispatchPlagiarismCheck`
- `apps/web/src/lib/server/plagiarism-pair.ts` — `assertCanManagePlagiarism`, `loadPlagiarismPair`
- API: `packages/core/src/api/contract/plagiarism.ts` (operations), `apps/web/src/lib/server/api/router/plagiarism.ts` (handlers), `apps/web/src/lib/server/shared/plagiarism-view.ts` (report and flag serialisation shared with the detail pages); page `apps/web/src/routes/(app)/plagiarism/pairs/[pairId]/+page.server.ts`
- CLI: `packages/cli/src/commands/plagiarism.ts`
- UI: `apps/web/src/lib/components/features/plagiarism/AssignmentPlagiarismReport.svelte` (assignment, exam and contest detail pages)
- Schema: `Assessment`/`Exam`/`Contest` columns `plagiarismStatus`, `plagiarismResults` (JSON), `plagiarismReportUrl`, `plagiarismTriggeredAt`, `plagiarismCompletedAt`, `plagiarismTriggeredById`; `packages/db/prisma/schema/plagiarism.prisma` (`PlagiarismPairFlag`, `PlagiarismTriggerLog`, `PlagiarismContext`); `PlagiarismReportStatus` in `ops.prisma`
- Tests: `tests/unit/application/plagiarism-queries.test.ts`, `plagiarism-flags.test.ts`, `plagiarism-trigger-log.test.ts`; `tests/unit/temporal/plagiarism-activity.test.ts`; `tests/integration/api/plagiarism.test.ts`, `tests/integration/http/cli-posts.test.ts`

Out of scope: student-visible results, automatic penalties (use rejudge or score overrides), cross-activity or cross-language comparison, completion notifications (the UI polls).

## Acceptance criteria

### Permissions

- Assignment and exam targets: the actor's effective course role must be admin, course teacher or course TA (`canManageCourse`); platform teachers without membership are denied. A user without an active membership in the owning course gets 403 `"You are not a member of this course."` on the API and on the pair page (WEB-10); course students get the staff-only denial below.
- Contest targets: platform admin or the contest creator.
- Denials: trigger `"Only staff can trigger plagiarism checks."`, report view `"Only staff can view plagiarism reports."`, source view `"Only staff can view plagiarism source code."`. Students never see reports, pairs or sources.
- Archived courses (ASM-26): triggering a run and flagging or unflagging an assignment or exam pair fail with `ValidationError("Archived courses are read-only.")` inside the write transaction, for admins too. Reports, pairs and existing flags stay readable; the pair page hides the flag controls.

### Target resolution

- The required `contextType` (`assessment`, `exam` or `contest`; query on reads, body on the trigger) selects the parent named by `[contextId]`; another value is 400. Unknown ids return 404 `"Exam not found."`, `"Contest not found."` or `"Assignment not found."`.
- Contest targets resolve with `courseId: ""`.

### Trigger and lifecycle

- `POST /api/plagiarism/[contextId]/reports` writes a `PlagiarismTriggerLog` row (who, when, `priorPairCount`) and, in the same transaction, sets `plagiarismStatus = pending`, clears results, report URL and completion time, records trigger time and user, dispatches the workflow, and returns 202 `{ contextType, contextId, status: "pending" }` with `Location` set to the report URL.
- At the final exam deadline the existing auto-close workflow waits for in-window, non-sample submissions to finish judging, then triggers a report with a system receipt. The receipt is unique to the exam schedule revision. A replaced worker cannot publish results over a newer exam report. Stale timers and archived courses skip it. Staff can still trigger fresh reports manually.
- Workflow id `plagiarism-${targetType}-${targetId}` on the platform task queue with `workflowIdConflictPolicy: TERMINATE_EXISTING`: re-triggering terminates an in-flight run and starts a fresh one.
- The activity sets `running`, then `completed` with `{ pairs }` and `plagiarismCompletedAt`, or `failed` on any error and rethrows. Activity options: `startToCloseTimeout: "10m"`, `maximumAttempts: 3`.
- `plagiarismReportUrl` is always null for Dolos runs.
- If the parent row is deleted mid-run, the next write fails and the workflow fails.

### Analysis

- Input: `accepted` submissions of the target; exam reports and their source views restrict submissions to the exam context, non-sample runs and server receipt times `startsAt <= createdAt < endsAt`; per `(userId, problemId)` only the highest-scoring one is kept. Before Dolos tokenization, a multi-file submission is concatenated in sorted path order, each file preceded by a separator line `// === <path> ===` (`# === <path> ===` for Python) (`boundaryMarkerFor`).
- Groups are `(problemId, language)`; each supported language (`c`, `cpp`, `go`, `java`, `javascript`, `python`, `rust`, `typescript`) uses its own tree-sitter parser and a fresh `Dolos` instance. Pairs never cross groups.
- An unknown language value fails the report (no skip, no fallback). A native addon load failure fails the report; fix by rebuilding the worker image for the target.
- Groups with fewer than two submissions are skipped. No accepted submissions → `completed` with `{ pairs: [] }`.
- Each pair: `problemId`, `userId1`, `userId2`, `similarity` (0–100, symmetric), `longest` and `overlap` (AST tokens).

### Retrieval

- `GET /api/plagiarism/[contextId]/reports` returns `{ items: [report], nextCursor: null }`, or `{ items: [], nextCursor: null }` when never triggered. A report carries `status`, `reportUrl`, `triggeredAt`, `completedAt`, `pairs` (parsed from the stored results, each with its `pairKey`, most similar first) and the context's `flags`.
- `GET /api/plagiarism/[contextId]/sources/[userId]/[problemId]` returns `{ submissionId, files }` with every file of the selected submission, or 404 `source_not_found` when the student has none.

### False-positive flags

- Staff flag a pair (`POST /api/plagiarism-flags`, 201 with the flag and `Location: /api/plagiarism-flags/[id]`) and unflag it (`DELETE /api/plagiarism-flags/[id]`, 204). The key is the two user IDs sorted and joined with `|`, then `|problemId`; flags are unique per `(contextType, contextId, pairKey)` and repeated flags upsert.
- A pair of the same user twice, or missing fields, is a `ValidationError`.

### UI

- Staff see whether a report exists and can run a check on writable activities. The tab polls active checks. A visible exam tab also fetches the final report after the deadline even when no check was running when the tab opened.
- `completed`: pairs bucketed High (≥ 70), Medium (50–69) and Low (< 50) as histogram and table; flagged pairs are hidden unless the "show flagged" toggle is on.
- Each pair opens a side-by-side source dialog and links to the Monaco diff page `/plagiarism/pairs/[pairId]`, which resolves the pair for assignment, exam or contest targets.

## CLI

`nojv plagiarism run|status|pairs|compare|flag|unflag` take the activity as `--assignment`, `--exam` or `--contest` and call the operations above with a CLI credential, so the same staff checks apply. `pairs` hides flagged pairs and pairs below 50% similarity unless `--flagged` or `--min` says otherwise, as the web tab does. `compare` prints both sources or writes them under `--out <dir>/<userId>/` for `diff -r`. `unflag` takes a flag id or a pair and only prints what it would remove unless given `--yes`.
