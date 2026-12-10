# Web application decisions

Durable decisions for the SvelteKit web app: routes, forms, error handling, notifications, drafts and user-facing pages. Read the relevant entries before planning a change here; a change that contradicts an entry must say so and update or replace the entry in the same PR. Current mechanics live in [Frontend Surface](../architecture/FRONTEND.md).

### WEB-01 Top-level detail and solve routes, layout-enforced gates

**Decided:** 2026-04 · **Source:** [2026-04-16-cuid-url-unification-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-16-cuid-url-unification-design.md), [2026-04-14-course-experience-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-14-course-experience-redesign.md), [2026-05-27-submission-unification-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-27-submission-unification-design.md)

Detail pages live at `/assignments/[id]`, `/exams/[id]`, `/contests/[id]` with role-gated tabs; solve pages are `/<kind>/[id]/problems/[problemId]` (practice: `/problems/[problemId]`) and all render the shared `ProblemSolveView`. Practice, assignment, contest and exam keep separate route trees because the path tags the submission context and the exam lock depends on the `/exams/[examId]` boundary; `/submissions/[id]` is the staff review and student self-view. Per-course lists and `new` pages stay under `/courses/[courseId]/...`. Three unrelated URL shapes with separate gates were replaced so child routes cannot forget a check.

- Rejected: course-nested detail routes; exam solve URLs ending in `[idx]`; collapsing every context into `/problems/[id]`.
- Rule: each context root enforces its gate in its layout; a new context kind follows the same shape.
- Rule: the solve loader scopes submissions to user + context + problem; the view never filters them itself, and never mixes other contexts' submissions into a contest or exam workspace.
- Code: `apps/web/src/lib/server/problem-solve.ts`, `apps/web/src/routes/(app)/`

### WEB-02 Every form failure is visible through typed messages and one action wrapper

**Decided:** 2026-04 · **Source:** [2026-04-11-silent-failure-and-problemids-fix](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-11-silent-failure-and-problemids-fix.md), [2026-06-12-full-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-12-full-audit-remediation.md), [#629](https://github.com/NOJV-TW/NOJV/pull/629)

Actions return a superforms `message()` of type `FormMessage = { kind, text }` rendered by the shared `FormError` banner, with field errors inline. Actions go through `withAction`, mapping domain HttpError/ZodError to `fail(status)` like `apiHandler`/`handleLoad`. `fail(400, { form, error })` was silently discarded, and raw domain throws became 500s.

- Rejected: `fail(400, { form, error })`.
- Rule: every action failure surfaces as a banner or field error; never fail silently.
- Rule: components create superforms through `appSuperForm`, which turns results that carry no form (the shared rate limiter's 429/503, uncaught errors) into the form's error message instead of letting superforms throw; ESLint forbids importing `superForm` directly.
- Code: `apps/web/src/lib/types/form-message.ts`, `apps/web/src/lib/server/shared/action-handlers.ts`, `apps/web/src/lib/utils/super-form.ts`

### WEB-03 Fail loudly on corrupt data; validate every persisted blob on read

**Decided:** 2026-04 · **Source:** [2026-04-12-codebase-cleanup-audit](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-12-codebase-cleanup-audit.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md)

Domain lookups (`get*`/`load*`/`fetch*`/`require*`) throw instead of returning null or synthesizing fallbacks; boundaries catch via `handleError` and the load wrapper. Cross-deploy blobs (Redis, S3, JSON columns) are schema-validated on read: stored verdict detail throws `IntegrityError`, caches recompute on mismatch. A `safeParse` fallback once showed students a fake `wrong_answer`, and bare `as` casts served stale shapes after deploys.

- Rejected: `safeParse` fallbacks that fabricate values; bare `as` on stored data.
- Rule: nullable query returns need the `intentional-nullable` escape hatch (`scripts/check-query-returns.mjs`).
- Rule: student-controlled data (e.g. interactive stderr reports) passes a `@nojv/core` schema before use.
- Code: `scripts/check-query-returns.mjs`, `packages/application/src/submission/details.ts`, `apps/web/src/hooks.server.ts`

### WEB-04 Durable notifications are separate from toasts

**Decided:** 2026-04 · **Source:** [2026-04-19-notification-center-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-19-notification-center-design.md), [2026-04-19-notification-center-plan](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-19-notification-center-plan.md), [2026-09-03-announcement-notification-links](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-09-03-announcement-notification-links.md)

A `Notification` row is a persistent review-later event behind the navbar bell; toasts are ephemeral session feedback. Rows store `{type, params}` rendered client-side through paraglide, so a locale switch updates old rows. Email delivery follows per-user preferences, falling back to the login email. Offline users previously had no way to find enrollments or deadlines.

- Rejected: a `/notifications` page, push/service workers, digests. Earlier: no email and no preferences (v1, 2026-04) — added later.
- Rule: never copy verdicts or form-success events into notifications.
- Rule: keep at most 50 per user, pruned in the insert transaction; the DB is the truth and the client refetches after SSE reconnect.
- Rule: legacy `announcement_published` rows without `linkUrl` resolve through one shared resolver for list and SSE; malformed params keep a null link, and identifiers are URL-encoded.
- Code: `packages/db/src/repositories/notification.ts`, `packages/application/src/notification/`

### WEB-05 The server holds the code draft of record, keyed by context, problem and language

**Decided:** 2026-09, revised 2026-10 · **Source:** [2026-05-11-code-draft-autosave-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-11-code-draft-autosave-design.md), [2026-09-23-server-code-drafts](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-09-23-server-code-drafts.md), [#641](https://github.com/NOJV-TW/NOJV/pull/641), [#645](https://github.com/NOJV-TW/NOJV/pull/645)

`CodeDraft` keyed by (user, contextKey, problem, language) holds unsubmitted code with autosave; the browser keeps only unacknowledged edits in a v2 local cache sealed with a per-user AES-GCM key and deletes them once acknowledged. Contexts (`practice`, `assignment:`, `exam:`, `contest:`, `virtual:`) never share drafts. Students lost code on reload, and plain localStorage lost exam code on shared lab PCs and could leak it to the next user.

- Rejected: server-side encryption at rest (access control is the boundary); staff visibility of drafts; TTL expiry. Earlier: localStorage-only drafts saved on Ctrl+S with no server sync (v1, 2026-05), then local autosave (2026-06) — replaced by server `CodeDraft` rows.
- Rule: draft keys always include the context so drafts never leak across contexts.
- Rule: owner-only access; exam drafts need an active exam session on a published, not-ended exam containing the problem, and an active exam session sees only that exam's drafts.
- Rule: contest drafts need the contest to be running and the user to participate; contest managers are exempt. Test's judge-program source endpoint does not use this check; it grants the problem page's view access for the context (JDG-15).
- Rule: drafts use their own rate limiter, never the submission budget; no pushes after a failed initial load; last write wins.
- Rule: when local storage is full, evict the oldest drafts; no scheduled expiry.
- Code: `packages/application/src/code-draft.ts`, `packages/db/prisma/schema/submission.prisma`, `apps/web/src/lib/server/api/router/drafts.ts`, `apps/web/src/lib/services/draft-sync.ts`, `apps/web/src/lib/stores/code-draft.ts`

### WEB-06 Activity heatmap, streak and trend are bucketed client-side in local time

**Decided:** 2026-05 · **Source:** [2026-05-18-feature-completion-batch](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-18-feature-completion-batch.md)

The dashboard returns raw submission timestamps for a 365-day window and the browser groups them by local calendar day. UTC buckets put users outside UTC on the wrong day.

- Rejected: Earlier: UTC-bucketed `UserDailyActivity` table with a 30-day window — removed.
- Rule: do not reintroduce server-side UTC day bucketing for per-user activity.
- Code: `apps/web/src/lib/utils/activity.ts`, `apps/web/src/routes/(app)/dashboard/+page.server.ts`

### WEB-07 Public profiles are opt-in and hidden ones 404

**Decided:** 2026-07 · **Source:** [2026-07-10-gradebook-public-profile](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-10-gradebook-public-profile.md)

`User.profilePublic` defaults to false. Public profiles are viewable without login; private ones only by the owner and effective admins. Only solved public, published problems are shown, and distributions derive from that set. This avoids leaking account existence or private solves.

- Rule: "missing" and "not visible" return the same 404.
- Rule: admin checks use the effective role, never the stored role alone.
- Code: `packages/application/src/user/profile.ts`, `apps/web/src/routes/(public)/users/[id]`

### WEB-08 Admin mode routes content navigation to the global admin lists

**Decided:** 2026-09 · **Source:** [2026-09-07-admin-content-entry](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-07-admin-content-entry.md)

With admin mode active, the courses/assignments/exams/contests lists redirect to the existing `/admin/*` lists, which query all resources and authorize the effective actor. Personal lists were shown in admin mode, and reuse avoids a second list implementation.

- Rejected: a duplicate list implementation; any stored-role authorization bypass.
- Rule: admin viewing or editing never creates course memberships; lifecycle edit restrictions still apply.
- Code: `apps/web/src/routes/(app)/{courses,assignments,exams,contests}/+page.server.ts`

### WEB-09 SvelteKit v3 uses native imports and runtime proxy origin

**Decided:** 2026-10 · **Source:** [#659](https://github.com/NOJV-TW/NOJV/pull/659)

Use SvelteKit v3 with adapter-node v6, explicit native `#lib/*` imports and Vite
plugin configuration. Explicit environment declarations keep private variables
server-only. Adapter-node derives origin from Host and the trusted proxy's
`x-forwarded-proto`, keeping release images independent of deployment addresses.
Expected framework errors preserve their safe status/message; unknown errors are
sanitized. Better Auth links redirect only to the selected provider's origin,
and unlink requests resolve the current user's account row before calling its API.

- Rejected: retaining SvelteKit v2 security advisories; an alias compatibility layer; baking a production origin into the image.
- Rule: the ingress must overwrite forwarded protocol and preserve Host; never trust arbitrary public proxy headers without this boundary.
- Code: `apps/web/vite.config.ts`, `apps/web/src/env.ts`, `apps/web/src/hooks.server.ts`, `infra/charts/nojv/templates/web.deployment.yaml`

### WEB-10 Course-scoped resources answer 403 to non-members and 404 to members who cannot see them

**Decided:** 2026-12 · **Source:** [#703](https://github.com/NOJV-TW/NOJV/pull/703) (codebase audit API-08), [#704](https://github.com/NOJV-TW/NOJV/pull/704)

An authenticated user who is not an active member of the owning course gets 403 ("You are not a member of this course.") for the course and for everything under it: assignments, exams, code drafts in an assignment or exam context, clarifications of an assignment or exam, plagiarism reports, sources, flags and pair pages of an assignment or exam, and the context submission history and export. This holds in the API and in page loads. A course member gets 404 for a resource that is missing or not visible to them, such as a draft assignment or exam or another student's private clarification, and keeps the existing staff-only 403 where only staff may act. One person may legitimately hold several accounts (accounts are never merged, SEC-02 in security.md), so a user signed in with the wrong account must be told they are not a member rather than that the link is broken. Resource IDs are unguessable cuids, so the 403 discloses nothing useful.

- Rejected: 404 for non-members everywhere, which hid the wrong-account case from multi-account users. WEB-07's "missing and hidden share one 404" stays limited to public profiles.
- Rejected (#703): limiting the rule to the course, assignment and exam gates, which left drafts, clarifications, plagiarism and context submissions answering 404 or a staff-only message to non-members.
- Rule: check course membership before resource visibility; only a member can reach the 404 branch. Missing resources keep their existing answer. Contest and practice contexts are not course-scoped and keep their own rules.
- Code: `apps/web/src/lib/server/course-access.ts`, `packages/application/src/assignment/queries.ts` (`getAssignmentAccess`), `apps/web/src/lib/server/api/router/exams.ts`, `apps/web/src/routes/(app)/exams/[examId]/+layout.server.ts`, `packages/application/src/code-draft.ts`, `packages/application/src/clarification/permissions.ts` (`assertCourseMemberOfContext`), `packages/application/src/plagiarism/flags.ts`, `apps/web/src/routes/(app)/plagiarism/pairs/[pairId]/+page.server.ts`, `packages/application/src/submission/history.ts` (`assertContextSubmissionsRead`)
