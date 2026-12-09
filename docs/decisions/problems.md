# Problems and submissions decisions

Durable decisions for the problem model, authoring, publication, ownership, and the submission lifecycle outside the judge itself. Read the relevant entries before planning a change here; a change that contradicts an entry must say so and update or replace the entry in the same PR. Current mechanics live in [Judge Pipeline](../architecture/JUDGE_PIPELINE.md), [Database Schema](../architecture/DATABASE.md) and [Product Sense](../product/PRODUCT_SENSE.md).

### PRB-01 Three problem types; workspace files instead of templates

**Decided:** 2026-04, revised 2026-10 · **Source:** [2026-04-09-problem-ui-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-09-problem-ui-redesign.md), [2026-04-12-codebase-cleanup-audit](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-12-codebase-cleanup-audit.md), [2026-05-12-full-source-system-templates-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-12-full-source-system-templates-design.md), [2026-04-01-cp-problem-judge-mapping](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-01-cp-problem-judge-mapping.md), [#628](https://github.com/NOJV-TW/NOJV/pull/628), [#629](https://github.com/NOJV-TW/NOJV/pull/629), [#645](https://github.com/NOJV-TW/NOJV/pull/645)

Problem types are `full_source`, `multi_file` and `special_env`. `multi_file` problems use `ProblemWorkspaceFile` (problem, language, path) with whole-file visibility `editable`/`readonly`; the server merges the student's editable files with the rest and judges the whole tree. `full_source` accepts every supported language with system `LANGUAGE_TEMPLATES` starters and no teacher starters. One model covers single-file, fill-in-function, library and multi-file problems without hidden wrapping code.

- Rejected: a LeetCode-style `function` type with `driverCode`, insertion markers, `editableRegions` or `assembleSource` templates (use `multi_file` plus a readonly driver); per-file editable regions; letting workspace files decide `full_source` languages; function-mode, custom-script and score-stage judge kits. Nondeterministic or subjective course tasks get deterministic statements or manual grading instead of new judge modes.
- Rule: no insertion markers or driver injection; students submit whole editable files.
- Rule: workspace-file requirements and language filtering apply only when `type === "multi_file"`.
- Rule: a `multi_file` language is allowed exactly when it ships an editable `main.<ext>`; there is no allowed-languages column, so the editor derives its ticks from entry files and drops unticked languages' files on save.
- Rule: published problems never change type through any path, and the workspace action refuses `special_env` problems, whose limits and config have their own guarded actions.
- Rule: workspace files give no confidentiality: students read every one in the editor or through Test, and student code can read them during judging. Do not put secrets or testcase answers in workspace files.
- Rejected: a `hidden` visibility (removed 2026-10, [#645](https://github.com/NOJV-TW/NOJV/pull/645)). It gave no confidentiality, since official judging and student code read the file and browser Test would have to ship it; production had no hidden files on 2026-10-07; and authors took it for a secret. Earlier: isolating hidden workspace code from student execution; files that must run with student code stay inside that execution's trust boundary.
- Code: `packages/core/src/types.ts`, `packages/application/src/problem/details.ts`, `packages/core/src/language-templates.ts`

### PRB-02 Judge settings live in one validated `judgeConfig` JSON column

**Decided:** 2026-04 · **Source:** [2026-04-03-problem-config-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-03-problem-config-redesign.md), [2026-04-03-problem-config-implementation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-03-problem-config-implementation.md), [2026-05-27-problems-filter-sidebar](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-27-problems-filter-sidebar.md), [#629](https://github.com/NOJV-TW/NOJV/pull/629)

Eight scattered judge columns became one Zod-validated `Problem.judgeConfig` (type, checker/interactor language, compare, runtime env). The schema was fragmented with no single validated source.

- Rejected: separate columns per judge feature; a denormalized `judgeType` column for filtering (filters read `judgeConfig.type`).
- Rule: validate through `judgeConfigSchema` in `@nojv/core`; a null config or missing `type` means `standard`.
- Code: `packages/core/src/schemas/judge-config.ts`, `packages/db/prisma/schema/problem.prisma`

### PRB-03 Samples are presentation data, not testcases

**Decided:** 2026-04, revised 2026-10 · **Source:** [2026-04-09-problem-ui-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-09-problem-ui-redesign.md), [#629](https://github.com/NOJV-TW/NOJV/pull/629), [#641](https://github.com/NOJV-TW/NOJV/pull/641), [#645](https://github.com/NOJV-TW/NOJV/pull/645)

Sample input/output pairs live in `Problem.samples` (JSON); every `TestcaseSet` is a judged subtask with weight ≥ 0. Samples are problem presentation, not grading data. A teacher may add a 0-point set (for example the sample cases) so every submission is judged on it without it adding points; a failing 0-point set still shows in the verdict. Publishing requires the subtask weights to total more than 0, and a problem that is published or used in an activity cannot have its set weights or sets changed so that the total drops to 0; an unused draft may pass through 0 while its subtasks are being built.

- Rejected: samples as a flagged or hidden `TestcaseSet` (`isHidden` was removed). Earlier: every `TestcaseSet` weight > 0 (teachers need judged 0-point sets, 2026-10).
- Rule: do not reintroduce sample flags on `TestcaseSet`; sample-only runs read `Problem.samples`, never 0-point sets.
- Rule: on an interactive problem a sample's `input`/`output` are the two sides of its transcript, and `interactorInput` is the interactor's input file for that sample; saving samples on an interactive problem requires a non-blank `interactorInput` on each, which students see and Test feeds to the interactor (JDG-15). Switching an existing problem to interactive does not check samples; samples without one are left out of Test. `ProblemStatement.interactionFormat` (Markdown) describes the interactor's input and behaviour and is shown only on interactive problems.
- Rule: browser Test on a checker problem uses `sample.output` as the answer file; a sample output the checker rejects shows WA in students' Test, so authors press Test on their own problem (JDG-15).
- Rejected: a separate sample answer field for Test.
- Code: `packages/db/prisma/schema/problem.prisma`, `packages/core/src/schemas/problem.ts`, `packages/application/src/problem/mutations/records.ts`, `packages/application/src/problem/subtask-points.ts`, `apps/web/src/lib/components/features/problem/editors/use-editor-run.svelte.ts`

### PRB-04 Testcase and workspace content live in object storage behind versioned pointers

**Decided:** 2026-04 · **Source:** [2026-04-13-testcase-blob-storage-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-13-testcase-blob-storage-design.md)

Testcase input/output/aux files and workspace file contents live in `@nojv/storage`; rows hold JSON pointers (`inputStorage`, `contentStorage`) to immutable `.../versions/{v}/...` keys verified by size and SHA-256. Large TEXT rows inflated queries, backups and edit payloads.

- Rejected: overwrite-in-place keys with plain `*Key` columns (original plan); wrapping S3 I/O in a Prisma transaction (holds a pooled connection over network I/O); deleting blobs before the DB row; multipart, presigned client upload or inline small-file storage.
- Rule: upload blobs before committing pointers; never hold a DB transaction across object-storage I/O.
- Rule: the DB is the source of truth; blob cleanup follows DB deletion through durable cleanup, and forks share pointers.
- Rule: build keys only in `packages/storage/src/keys.ts`.
- Rule: every object-storage backend must pass `tests/integration/storage/s3-conformance.test.ts` (atomic `If-None-Match: *`, SHA-256 checksum rejection) before it holds these objects; CI runs it against Versity ([#541](https://github.com/NOJV-TW/NOJV/pull/541)).
- Code: `packages/storage/src/keys.ts`, `packages/application/src/shared/storage-object-lifecycle.ts`, `tests/integration/storage/s3-conformance.test.ts`

### PRB-05 Problem images are public objects referenced from Markdown

**Decided:** 2026-04, revised 2026-10 · **Source:** [2026-04-06-image-upload-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-06-image-upload-design.md), [#628](https://github.com/NOJV-TW/NOJV/pull/628), [#687](https://github.com/NOJV-TW/NOJV/pull/687)

Editors upload a file or explicitly import an external URL via `POST /api/problems/[id]/images`; the owned, public object URL goes into Markdown. Content/discussion images belong to the uploading user. `UploadedImage` records ownership and reserves capacity before storage writes, including interrupted writes until cleanup confirms deletion. Permanent copies consume the author's budget, never the reader's.

- Rule: png, jpeg, gif and webp only, at most 5 MB, magic bytes checked, problem-edit permission required.
- Rule: problem image paths are publicly readable; never store secret material there.
- Rule: existing images are inventoried before new uploads. Preserve existing over-quota content and reject increases; do not infer that removing a Markdown reference makes an image safe to delete. Forks share object keys and copy ownership records so deleting the source does not delete a fork's images.
- Rule: the inventory and the dependent search read every Markdown field that takes problem image uploads: the statement fields, testcase-set and workspace-file descriptions, and sample explanations. Add a field to both before enabling upload on it.
- Rule: user content images have a 50 MiB combined budget. Avatars are WebP, at most 1 MiB, with one current version and at most one replacement awaiting cleanup.
- Rejected: unlimited image uploads; charging the first reader for a permanent external-image cache; deleting existing content just to satisfy the new budget.
- Code: `packages/storage/src/images.ts`, `apps/web/src/routes/api/problems/[id]/images/+server.ts`

### PRB-06 Author uploads have a per-problem budget and safe bundle import

**Decided:** 2026-05, revised 2026-10 · **Source:** [2026-05-28-storage-unification-and-uploads](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-28-storage-unification-and-uploads.md), [#628](https://github.com/NOJV-TW/NOJV/pull/628), [#687](https://github.com/NOJV-TW/NOJV/pull/687)

Upload routes require API auth, problem-edit access and the write rate limiter; each problem has a shared 50 MiB budget for images, testcases, workspace files and checker/interactor. Capacity checks run under the problem lock before accepting an increase, so simultaneous file and image writes cannot bypass the total. Zip bundles hold only testcases, workspace files and checker/interactor, with at most 200 entries and 50 MiB uncompressed, rejecting `..` and absolute paths. Author convenience without resource exhaustion or path traversal.

- Rejected: excluding images from the problem budget; checking capacity only before acquiring the owner lock.

- Code: `packages/application/src/problem/storage-budget.ts`, `packages/application/src/problem/bundle.ts`

### PRB-07 `displayId` is for display only; URLs keep the cuid

**Decided:** 2026-07 · **Source:** [2026-05-10-problem-display-id-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-10-problem-display-id-design.md), [2026-05-10-problem-display-id](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-10-problem-display-id.md)

Problems show a global integer `#N` via `formatProblemDisplayName`; routes, params, foreign keys and keyed lists use the cuid (see DAT-02 in data.md). Truncated cuids mean nothing to users, while cuids resist enumeration. `displayId Int?` stays null for drafts and is set server-side to `max(displayId)+1` under a transaction advisory lock the first time a problem is published (published forks allocate the same way), then never changes.

- Rejected: `/problems/42` URLs or any displayId-to-cuid lookup API; per-author or per-course numbering; client-chosen ids. Earlier: `@default(autoincrement())` at creation (2026-05), which burned numbers on drafts — replaced by migration `20260705000000_problem_displayid_on_publish`.
- Rule: never route by or expose a lookup by `displayId`; create/update schemas must not accept it.
- Rule: never renumber a published problem; `max+1` can reuse the number of a deleted highest-numbered problem, so do not treat `displayId` as a permanent external identifier.
- Code: `apps/web/src/lib/utils/format-problem-display-name.ts`, `packages/application/src/problem/mutations/publishing.ts`, `packages/db/src/repositories/problem.ts`, `packages/application/src/problem/fork.ts`

### PRB-08 Draft lifecycle and server-enforced publish/delete guards

**Decided:** 2026-04 · **Source:** [2026-04-03-problem-config-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-03-problem-config-redesign.md), [2026-06-12-full-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-12-full-audit-remediation.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md), [2026-09-09-draft-delete](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-09-draft-delete.md), [#629](https://github.com/NOJV-TW/NOJV/pull/629)

New problems start as `draft` (students may only create private drafts) so authors can configure judging before anyone sees them. Published problems never revert to draft; only unused drafts can be deleted, and completed practice reference submissions are deleted with them (storage cleanup enqueued atomically). Contest/exam/assessment/course problem links are `onDelete: Restrict` because `Submission.problem` still cascades and an unpublish-then-delete could wipe a live contest's submissions.

- Rejected: route-only or client-only (`canPublish`) checks, which a tampered POST bypasses; letting reference submissions block draft deletion.
- Rule: status changes only through the dedicated publish action; draft-save schemas omit `status`; `assertProblemPublishable` runs server-side in the domain.
- Rule: deleting a linked problem returns a ConflictError, not a raw P2003; ordinary submissions, active judging, activity links and audit history still block deletion.
- Rule: lock submission rows during draft delete to fence concurrent rejudge; UI treats SvelteKit HTTP-200 action failures as failures.
- Code: `packages/application/src/problem/mutations/records.ts`, `packages/application/src/problem/mutations/publishing.ts`, `apps/web/src/lib/utils/actions.ts`

### PRB-09 Publication requires a private, current reference solution

**Decided:** 2026-08, revised 2026-10 · **Source:** [2026-08-08-reference-solution-validation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-08-reference-solution-validation.md), [2026-08-15-reference-validation-editor-form](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-15-reference-validation-editor-form.md), [#629](https://github.com/NOJV-TW/NOJV/pull/629), [#645](https://github.com/NOJV-TW/NOJV/pull/645)

A standard problem publishes only with an accepted reference solution for the current judge configuration, authored in the editor's "Reference solution" section. It is an ordinary practice submission flagged `isReferenceSolution` against the full testcase set, pointed to by `Problem.referenceSolutionSubmissionId`, and tied to the problem's storage generation so any judge-affecting edit invalidates it. It validates the testcase and judge contract, not correctness.

- Rejected: a separate route or modal; ZIP upload; auto-generated editorials; review queues or approval states; schema defaults for time/memory limits (required fields).
- Rule: reference source is never public and never appears in lists or history; only the owner, an admin, or course staff with PRB-10 content read access (including staff of an archived course that shares the problem) may read it directly.
- Rule: only authorized publishers submit with the reference purpose.
- Rule: invalidation covers testcases, subtask weights, workspace files, judge config/checker/interactor, languages/type, limits and advanced config; subtask descriptions are presentation and do not invalidate.
- Code: `packages/application/src/problem/mutations/publishing.ts`, `packages/db/prisma/schema/submission.prisma`

### PRB-10 Personal ownership, course sharing and forks

**Decided:** 2026-09 · **Source:** [2026-09-08-problem-permissions](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-08-problem-permissions.md), [2026-08-15-problem-forks-admin-visibility](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-15-problem-forks-admin-visibility.md), [#629](https://github.com/NOJV-TW/NOJV/pull/629)

Every problem has one personal owner (`authorId`, `ON DELETE RESTRICT`). `CourseProblem` shares a problem with a course, and bound, active teachers/TAs of a non-archived course co-edit the private problems shared with it. Forks are independent private drafts with `forkedFromProblemId` lineage made by one transactional deep copy; public problems added to a course are forked into an importer-owned private copy.

- Rejected: course-owned problems; a generic ACL, per-problem collaborator lists or library roles; fork synchronization, merge or pending-review systems; auto-reassigning owners.
- Rule: authorization uses separate can-read, can-edit, owner-only management and target-course-usable checks; co-edit never grants sharing, self-fork, visibility or consent changes, bundle export or deletion. Pending roster rows grant nothing.
- Rule: the testcase ZIP download (`GET /api/problems/[id]/testcases/download`) follows content read access like single-testcase reads, so it includes staff of an archived course that shares the problem; it is not bundle export, which stays owner/admin-only.
- Rule: content mutations recheck the actor inside the transaction, locking Course, CourseMembership, CourseProblem before Problem; fork + library + activity writes commit atomically, and storage-reference accounting stays consistent on rollback.
- Rule: `resolveActivityProblems` keeps existing DB references (never client-claimed IDs), never re-forks an actor-owned problem, and reuses existing private copies.
- Rule: unsharing is refused while activities reference the problem; account deletion requires explicit ownership handover.
- Code: `packages/application/src/course/problem-library.ts`, `packages/application/src/problem/fork.ts`, `packages/application/src/problem/permissions.ts`

### PRB-11 Visibility, public publication and admin consent

**Decided:** 2026-08 · **Source:** [2026-08-15-problem-publication-permissions](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-08-15-problem-publication-permissions.md), [2026-08-08-reference-solution-validation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-08-reference-solution-validation.md), [2026-09-08-problem-permissions](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-08-problem-permissions.md), [#629](https://github.com/NOJV-TW/NOJV/pull/629)

`status` and `visibility` are independent. Any author may publish a private problem; public publication needs `canPublishPublicProblems` (platform teacher/admin, or active teacher/TA in a non-archived course) and creates a publisher-owned public fork, leaving the private source intact. `adminMayPublish` is the owner's one-time consent, consumed on use, for an admin to publish a non-owned problem; it never makes a problem discoverable or implies review. Students can author privately without an implied review promise.

- Rejected: a review queue, pending status or moderation dashboard (admins use an "All problems" tab); labelling consent as "Public"; teachers/TAs reviewing student problems.
- Rule: the database mutation is the trust boundary; admin authority uses the effective admin-mode role.
- Rule: the editor's Basic info save sends `visibility` and `adminMayPublish` only when the owner changes them, so a stale or co-editor form never reads as a visibility or consent change.
- Code: `packages/application/src/problem/mutations/publishing.ts`, `packages/application/src/problem/permissions.ts`

### PRB-12 special_env uses teacher-built, digest-pinned images in `advancedConfig`

**Decided:** 2026-07 · **Source:** [2026-07-12-special-env-image-ref](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-12-special-env-image-ref.md), [2026-07-13-release-preflight](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-13-release-preflight.md), [2026-06-14-advanced-judge-run-grade-split-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-14-advanced-judge-run-grade-split-design.md)

`Problem.advancedConfig` (Zod JSON, like `judgeConfig`) holds run, grade and optional service images, network mode and `maxScore`. Teachers build their own images and reference them as `@sha256:` digests from `ADVANCED_IMAGE_ALLOWED_REGISTRIES`. Creating special_env needs admin-granted `User.canCreateAdvancedProblems`; publishing needs an accepted test run with the exact configured images, after which judge settings are immutable. The k8s web pod has no docker and any verified account could reach a build path.

- Rejected: flat `advancedImageRef` columns; tarball/ZIP uploads built in the web pod (2026-06 design); an NOJV image build service; a human review queue; cosign or Kyverno.
- Rule: digest and allowlist checks apply at the input layer (create/draft schema, import), never in base `advancedConfigSchema`, so stored configs keep parsing on the judge read path.
- Rule: enforce the permission wherever `type` can become `special_env`; co-editors may keep already-approved identical digests, new images validate against the actor.
- Rule: `Submission.advancedConfigSnapshot` is audit only, never a judging input.
- Code: `packages/core/src/schemas/advanced-mode.ts`, `apps/web/src/lib/server/advanced-image-config.ts`

### PRB-13 special_env required paths are static literals

**Decided:** 2026-05 · **Source:** [2026-05-06-advanced-required-paths](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-06-advanced-required-paths.md)

`Problem.advancedRequiredPaths` lists literal relative paths (trailing `/` = folder must exist), checked by one pure `@nojv/core` validator in the browser and again on the server. Wrong ZIP structure produced cryptic compile errors and forced defensive judge scripts.

- Rejected: globs, optional markers, forbidden patterns, content/regex checks and "no extra files" (content-shape checks belong in the judge image).
- Rule: non-`special_env` problems must have an empty list; paths are relative, no `..`, `[A-Za-z0-9._-/]`, ≤256 chars, ≤50 entries; files match exactly, folders by prefix.
- Rule: the server always re-validates.
- Code: `packages/core/src/schemas/required-paths.ts`, `packages/application/src/submission/creation.ts`

### PRB-14 Problem library search and filters

**Decided:** 2026-05 · **Source:** [2026-05-27-problems-filter-sidebar](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-27-problems-filter-sidebar.md), [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md), [2026-06-11-post-audit-next-phase](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-11-post-audit-next-phase.md)

Filters live in URL params, combine with AND, and status is one of solved/attempted/untried/bookmarked; status counts cover the public published base set ignoring other filters, for signed-in users only. Any judge-method filter excludes `special_env`. Search runs full-text first and LIKE only when that returns nothing.

- Rejected: parallel FTS + LIKE on every query; a `to_tsvector` GIN index (Prisma cannot express it, breaking the zero-drift migration gate); cursor pagination; saved filter presets.
- Rule: do not add raw-SQL-only indexes the Prisma schema cannot express.
- Rule: bookmarks are `ProblemBookmark`, unique per (user, problem).
- Code: `packages/application/src/problem/list.ts`

### PRB-15 Submission creation commits an outbox row, then dispatches immediately

**Decided:** 2026-08 · **Source:** [2026-08-06-immediate-judge-dispatch](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-06-immediate-judge-dispatch.md), [2026-08-21-ui-and-reliability-fixes](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-21-ui-and-reliability-fixes.md)

A submission commits with a transactional outbox row, then makes an awaited best-effort Temporal start; the durable-work processor is recovery, not the latency path. `judge-{submissionId}` is the concurrency fence and `WorkflowExecutionAlreadyStarted` is success. The response stays `202 { submissionId, pollUrl, status }`.

- Rejected: marking a committed submission `system_error` because immediate dispatch failed.
- Rule: outbox first, then dispatch; a dispatch failure leaves the submission queued, and acceptance never manufactures SE.
- Code: `packages/application/src/submission/creation.ts`

### PRB-16 Stuck submissions sweep to `system_error`, which never costs an attempt

**Decided:** 2026-06 · **Source:** [2026-06-10-stale-submission-reaper](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-stale-submission-reaper.md), [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md)

A per-minute cron workflow moves non-terminal submissions whose `updatedAt` exceeds `SUBMISSION_PENDING_TIMEOUT_MINUTES` (default 10) to `system_error` with a status-guarded update, skipping those whose judge workflow is still running. `system_error` is excluded from attempt counts. Dead workers had left submissions stuck and burned attempts.

- Rejected: an admin-tunable `PlatformSetting` (2026-06, replaced by env); terminating workflows from the sweeper; lazy detection; a new status enum value; Temporal Schedule API; staleness by `createdAt` (rejudges requeue old rows).
- Rule: platform faults never use up attempts; status changes are guarded by the current status.
- Code: `packages/application/src/submission/sweep.ts`, `packages/db/src/repositories/submission/history.ts`

### PRB-17 Operation authority follows the submission's context

**Decided:** 2026-04 · **Source:** [2026-04-19-rejudge-and-score-override-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-19-rejudge-and-score-override-design.md), [2026-04-19-rejudge-and-score-override-plan](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-19-rejudge-and-score-override-plan.md), [Security remediation PR #628](https://github.com/NOJV-TW/NOJV/pull/628)

Rejudge and score operations share one matrix: practice by admins and the problem author; assignment/exam by admins and that course's teachers/TAs; contest by admins and the organizer. The problem author has no authority over submissions made inside an activity.

- Rule: a batch rejudge must be authorized for every matched submission or is rejected whole.
- Rule: teacher rejudge receives the authenticated actor, locks the requester and exact course membership/activity, problem and submission scope, and rechecks current authority in the transaction that commits all executions and dispatch work; ownership or staff revocation during snapshot preparation rejects the entire operation. Stored admin role never enables an inactive admin actor.
- Rule: a batch without a context scope is limited to the problem author and reaches only practice submissions.
- Code: `packages/application/src/submission/permissions.ts`

### PRB-18 Rejudge logs are summaries, idempotent per run, kept 90 days

**Decided:** 2026-06 · **Source:** [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md), [2026-06-12-full-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-12-full-audit-remediation.md)

`SubmissionRejudgeLog` stores a verdict summary, is upserted on `@@unique([submissionId, rejudgeRunId])` so retries keep the original `oldVerdict`, and is swept after 90 days. Full detail bloated the table and retries duplicated rows.

- Rule: Temporal activities that write rows must be idempotent under retry.
- Code: `packages/db/prisma/schema/submission.prisma`, `packages/application/src/submission/sweep.ts`

### PRB-19 One case-result schema and one verdict style source

**Decided:** 2026-05 · **Source:** [2026-05-27-submission-unification-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-27-submission-unification-design.md)

One `caseResultSchema` (verdict string, no `passed` flag) serves both `caseResults` and `subtaskResults`, and verdict styling comes only from `verdict-style.ts`. Context-explicit solve routes are WEB-01 in web.md; what students may see of each case is SEC-12 in security.md.

- Rejected: merging the two result containers; compatibility layers or data migrations for pre-production cutovers.
- Rule: submission list rows carry a context tag.
- Code: `packages/core/src/schemas/submission.ts`, `apps/web/src/lib/utils/verdict-style.ts`, `packages/application/src/submission/history.ts`

### PRB-20 Closed activities become practice without touching grades

**Decided:** 2026-04 · **Source:** [2026-04-16-practice-after-close-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-16-practice-after-close-design.md)

After an assignment, contest or exam ends, its participants can view and solve its problems as practice at `/problems/[id]`; scores stay frozen because practice submissions carry no context. `assertProblemViewAccess` grants this to historical participants of ended, published activities, and closed contest/assignment problem routes redirect there.

- Rejected: a `late` column in the grade matrix; post-close plagiarism re-scans.
- Rule: post-close submissions carry no activity context; the API still rejects expired context.
- Rule: never open during an ongoing exam (even after finishing early), for draft/unpublished activities, or to non-participants.
- Code: `packages/application/src/problem/permissions.ts`

### PRB-21 Status and judge generation drive submission tracking

**Decided:** 2026-09 · **Source:** [2026-09-21-submission-history](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-21-submission-history.md), [#592](https://github.com/NOJV-TW/NOJV/pull/592), [#637](https://github.com/NOJV-TW/NOJV/pull/637)

Tracking belongs to the authenticated session (SSE wakeups, 5 s visible polling while work is in flight and 30 s otherwise, route invalidation only on an observed change, bounded reads) keyed on status and `judgeGeneration`, not on whether a result exists; pending rejudges hide previous scores and terminal errors need no result file. Workspace history appends batches of 50; teacher/standalone lists use numbered 50-row pages with stable scoped snapshots of the row set and a new-submission prompt.

- Rejected: a new state package or DB table; a permanent notification panel; invalidating route data on every poll tick (each signed-in tab re-ran its page load every 5 s).
- Rule: requests bind to the current context and late responses must not overwrite a newer one; background refresh preserves filters, pagination and unsaved grading edits.
- Rule: browser rejudge-progress responses expose only status and counts.
- Code: `packages/application/src/submission/history.ts`

### PRB-22 Every non-sample submission waits a per-problem cooldown with a platform minimum

**Decided:** 2026-10 · **Source:** [PR #634](https://github.com/NOJV-TW/NOJV/pull/634)

In every context (practice, assignment, exam, contest, virtual) a user's non-sample submission to a problem must come at least `max(activity submitCooldownSec, SUBMIT_COOLDOWN_MIN_SEC)` seconds after their previous one to the same problem in the same context; assignments, practice and virtual contests use the platform minimum alone. One env value is both the platform cooldown and the minimum for exam and contest settings, so teachers and students learn one rule: "wait N seconds before resubmitting this problem". Test never creates a submission and is exempt (JDG-15). The Data Structures exams of 2026-10 had 29–58% of submissions within 60 s of the same student's previous one on the same problem.

- Rejected: a platform floor across all problems (the first 2026-10-05 draft; a second cooldown scope would mean two rules and two settings); capping each student's concurrently queued submissions (students cannot tell why they are blocked); a Redis cooldown key (DAT-10); relaxing the cooldown near an exam's end; answering 403 (the original choice, replaced when the API contract moved every rate limit to `429` with `Retry-After`, ENG-05; the `code` stays `submit_cooldown`).
- Rule: a refused submission answers `429` with `Retry-After` and `code: "submit_cooldown"`.
- Rule: the server enforces the maximum at submit time; form `min` attributes and the settings display only help teachers. A one-time migration raised stored exam and contest settings below 30 to 30.
- Rule: sample-only runs, reference solutions and `system_error` submissions neither wait nor count; other contexts never count.
- Rule: the 202 response carries `cooldownSec` so clients count down without a rejected request.
- Code: `packages/application/src/shared/submit-cooldown.ts`, `packages/application/src/submission/creation.ts`, `infra/charts/nojv/values.yaml` (`web.submitCooldownMinSec`)

### PRB-23 Activity exports preserve all submission attempts

**Decided:** 2026-11 · **Source:** [PR #679](https://github.com/NOJV-TW/NOJV/pull/679)

Assignment, exam and contest managers export the entire activity history through the existing context-read permission and snapshot boundary. The primary Export action bundles records and sources in one ZIP; its split-menu choices download CSV or source ZIP independently. The current transport and file contract lives in [Frontend Surface](../architecture/FRONTEND.md).

- Rejected: exporting only the visible page, filtered rows or best attempts; starting two automatic browser downloads for the default action.
- Rule: use stable user/problem/submission IDs for archive folders so repeated attempts and duplicate display names cannot overwrite each other.
- Rule: an absent source pointer is represented explicitly; corruption of a referenced object must fail the download instead of silently dropping an attempt.
- Code: `packages/application/src/submission/export.ts`, `apps/web/src/lib/components/features/coursework/SubmissionHistoryActions.svelte`
