# Security

Security controls as implemented: what must hold and where it is enforced. Attackers, scenarios and residual risk live in the [Threat Model](THREAT_MODEL.md); why-decisions live in [security decisions](../decisions/security.md) (`SEC-*`) and the sandbox entries of [judge decisions](../decisions/judge.md) (`JDG-*`).

## Key code

- `apps/web/src/hooks.server.ts` — per-request pipeline: client IP, CSRF, auth rate limits, session load, exam gates, security headers
- `apps/web/src/lib/server/hooks/request-security.ts` — `enforceCsrf`, `setSecurityHeaders`
- `apps/web/src/lib/server/shared/client-ip.ts` — `getClientIp`
- `apps/web/src/lib/server/shared/rate-limiter.ts`, `api-handler.ts` — limiters, `apiHandler`, `readBodyWithinLimit`
- `apps/web/src/lib/auth.server.ts` — better-auth config and `hooks.before` gates
- `apps/web/src/lib/server/auth.ts` — `requireAuth`, `requireApiAuth`, `requirePlatformRole`, `resolveCoursePermission`
- `apps/web/src/lib/server/step-up.ts` — admin access, super-admin session proof, step-up unlocks
- `packages/application/src/shared/permissions.ts`, `packages/application/src/problem/permissions.ts` — course and problem authorization
- `packages/core/src/api/` — contract operations and their `credentials` flag (`findApiOperation`), client header and minimum version
- `apps/web/src/lib/server/api/` — contract handler, procedure middleware, `participant-block.ts`
- `packages/application/src/api-token/` — CLI credential verification and the device flow
- `apps/web/src/lib/utils/markdown.ts` — DOMPurify sanitizer and remote-image rewrite
- `apps/web/vite.config.ts` — CSP
- `apps/worker/src/sandbox/docker/args.ts`, `apps/worker/src/sandbox/kubernetes/pod-spec.ts` — sandbox hardening
- `infra/charts/nojv/templates/{namespaces,sandbox-policy,worker-rbac,web.ingress,cloudflared.deployment}.yaml` — cluster-level controls
- `packages/application/src/problem/judge-program.ts` — judge-program source access for browser Test

## Sensitive Data

| Data                     | Storage                                                 | Protection                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credential passwords     | `Account.password`                                      | bcrypt (cost 10) via `emailAndPassword.password.hash`                                                                                                               |
| Temporary exam passwords | `ExamCredential.passwordHash` / `passwordCiphertext`    | scrypt hash + ciphertext keyed by `BETTER_AUTH_SECRET`; staff reveal; hard expiry                                                                                   |
| OAuth provider tokens    | `Account.accessToken` / `refreshToken`                  | Encrypted with `BETTER_AUTH_SECRET` (`account.encryptOAuthTokens`); never read by NOJV                                                                              |
| Session tokens           | `Session.token`                                         | httpOnly cookie; checked every request (no cookie cache)                                                                                                            |
| CLI credentials          | `ApiToken` prefix + sha256 hash                         | Shown or returned once, mandatory expiry (SEC-07); the CLI stores it in `credentials.json` with mode `0600`                                                         |
| Device codes             | `DeviceAuthorization.deviceCodeHash` (sha256)           | Expire after 15 minutes; exchanged once for a credential                                                                                                            |
| TOTP enrollment material | Redis, pending until confirmed                          | Encrypted; committed atomically with backup codes on confirmation                                                                                                   |
| Submission source        | Object storage `submissions/<id>/sources/<path>`        | Read only via domain helpers and the worker                                                                                                                         |
| Graded testcases         | `TestcaseSet` / `Testcase` + object storage             | Never reach non-staff (SEC-12); only `Problem.samples` is rendered                                                                                                  |
| Checkers and interactors | Object storage, behind verified script pointers         | Readable by anyone who may view the problem in a context, through `/api/problems/[id]/judge-program`; browser Test runs them (JDG-15). Authors own their robustness |
| Workspace files          | `ProblemWorkspaceFile` (`editable` / `readonly`)        | Shown to students and run by browser Test; compile/run can read them. Never store secrets or answers (PRB-01)                                                       |
| Advanced grade images    | Registry `t/<username>/…`                               | Hold answers; namespace-scoped registry tokens ([Sandbox](#sandbox-isolation))                                                                                      |
| Code drafts              | `CodeDraft` rows; unsynced edits in `localStorage`      | Owner-only; local edits sealed ([Integrity](#exam-and-contest-integrity))                                                                                           |
| Problem / user images    | Object storage, served same-origin via `/api/storage/*` | Public read; never store secret material there (PRB-05)                                                                                                             |
| Runtime secrets          | `.env` locally; chart Secret `nojv-runtime-secrets`     | `.env` untracked; `.env.example` shape-only                                                                                                                         |

## Request Boundary

### Client IP Trust Model (Cloudflare-only)

`getClientIp(event)` is the single client-IP source for exam IP rules, rate-limit keys and audit logs (SEC-09, OPS-08).

- Production reads only `CF-Connecting-IP`; a missing or non-IP value returns 403. No fallback to `X-Forwarded-For`, `X-Real-IP` or the socket address.
- Development (`NODE_ENV !== "production"`) accepts a valid `x-dev-ip` header, else `event.getClientAddress()`.
- The header is trustworthy only while Cloudflare is the sole path to the origin. Both chart edge modes enforce that:

| Mode                 | Origin exposure                                                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single-machine (k3s) | In-cluster `cloudflared` tunnel (`edge.cloudflared.enabled`) to a ClusterIP web Service; no NodePort or ingress                                                      |
| GKE                  | `gce` Ingress whose BackendConfig attaches a Cloud Armor policy allowing only Cloudflare CIDRs; production preflight refuses a missing policy, TLS or HTTPS redirect |

Rules: no non-Cloudflare path to the web origin may exist while the header is trusted. When changing edge trust, lock the origin first and remove the old mechanism in a later deploy; change `client-ip.ts` and the edge allowlist together. Setup: [Deployment — Cloudflare + Cloud Armor](DEPLOYMENT.md#cloudflare--cloud-armor-setup).

### CSRF and headers

SvelteKit `csrf.checkOrigin` is disabled so `/api/registry/token` can accept the Docker client's cross-origin form POST; `enforceCsrf` replaces it for every non-GET/HEAD/OPTIONS request:

- Form content types (`x-www-form-urlencoded`, `multipart/form-data`, `text/plain`, `x-sveltekit-formdata`) require `Origin` equal to the site origin (missing `Origin` fails).
- `/api/*` rejects a foreign `Origin`, and outside `/api/auth` requires `X-Requested-With: fetch`.
- Exempt: `/api/registry/token` (Basic/body credentials, no cookies) and requests with a bearer CLI credential, which carry no cookies.
- A valid `X-NOJV-Client` header (`<name>/<version>`) satisfies the custom-header requirement in place of `X-Requested-With: fetch`; the anonymous device-flow endpoints rely on it. The `Origin` checks still apply.

`setSecurityHeaders` sets `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, COOP/COEP/CORP same-origin/`require-corp`/same-origin, a restrictive `Permissions-Policy`, and HSTS in production. CSP (`vite.config.ts`, nonce mode `auto`): `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `form-action 'self'`; `img-src` allows only `self`, `data:`, `blob:`, GitHub/Google avatar hosts and Google Analytics. Google Analytics loads only after the visitor accepts the consent banner (`AnalyticsConsent.svelte`); the choice lives in `localStorage` under `nojv-analytics-consent` and can be reset from the privacy page.

### Body size

- Global adapter-node `BODY_SIZE_LIMIT` is 64 MiB (`infra/docker/web.Dockerfile`), sized for the largest upload (60 MB bundle). Do not lower it without re-checking that.
- `POST /api/submissions`: 2 MiB (`MAX_SUBMISSION_BODY_BYTES`), `Content-Length` pre-check then streamed count.
- Other JSON mutation routes: 1 MiB via `assertJsonBodyWithinLimit` + `readJsonBody` (`JSON_BODY_LIMIT_BYTES`); `readJsonBody` counts streamed bytes and returns 413 regardless of `Content-Length` (SEC-10).
- Image, avatar and workspace-file multipart bodies count streamed bytes before FormData parsing, bounded by the file limit plus 64 KiB for form fields and multipart framing; the file limit is checked again after parsing. Checker/interactor and bundle uploads enforce their own size limits.
- `/api/auth/*` and registry credential forms stop at 64 KiB before JSON or FormData parsing.

### Rate limits

`rate-limiter-flexible` on Redis (`RateLimiterRedis`), shared across web replicas. `apiHandler`-family wrappers and the contract procedure middleware key on `u:<userId>` when signed in (session or CLI credential), else client IP; all other limiters key on client IP.

| Limiter                       | Quota      | Applies to                                                                                                    |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------- |
| `apiRateLimiter`              | 300 / min  | `apiHandler` routes, contract reads and device-flow endpoints; per-replica memory fallback when Redis is down |
| `writeApiRateLimiter`         | 10 / min   | Contract writes (submissions, uploads, plagiarism runs, …)                                                    |
| `draftApiRateLimiter`         | 60 / min   | `/api/drafts`                                                                                                 |
| form actions                  | 20 / min   | `withRateLimit` form actions                                                                                  |
| `apiTokenAuthRateLimiter`     | 300 / min  | Bearer requests to credential-accepting operations, by IP before the database lookup                          |
| `authRateLimiter`             | 60 / min   | Every `/api/auth/*` request, including OAuth and exam sign-in                                                 |
| `signInRateLimiter`           | 5 / 15 min | `POST /api/auth/sign-in/email`, `/sign-in/username`                                                           |
| `examSignInRateLimiter`       | 3 / 10 s   | `POST /api/auth/sign-in/exam-password`, keyed by IP + normalized username ¹                                   |
| `otpSendRateLimiter`          | 3 / 10 min | Email OTP sends                                                                                               |
| `stepUpAttemptRateLimiter`    | 5 / 10 min | Step-up verification attempts                                                                                 |
| `registryTokenRateLimiter`    | 60 / min   | `/api/registry/token`                                                                                         |
| `remoteAssetFetchRateLimiter` | 120 / min  | Authenticated remote-image relay, keyed by user                                                               |

¹ Students sharing a classroom IP do not consume each other's quota; invalid usernames share one bucket per IP.

- Quotas count every attempt, including successful sign-ins.
- In production, every limiter except `apiRateLimiter` fails closed (429 limited, 503 unavailable) on operational Redis errors; programming errors propagate (DAT-12).
- Development uses in-memory limiters with a ×1000 multiplier.

## Authentication and Sessions

Behavior specs: [Login and security verification](../features/login-security.md). Decisions: SEC-01 to SEC-08.

- Cookies are pinned in `advanced.defaultCookieAttributes` to `{ httpOnly: true, secure: NODE_ENV === "production", sameSite: "lax" }` so a library upgrade cannot relax them; `lax` is required for the top-level OAuth callback.
- `emailAndPassword.disableSignUp: true`; credential accounts are admins created by `db:bootstrap-admin`. OAuth (GitHub, Google) can create a fresh account, which grants nothing beyond public surfaces: enrollment is teacher-driven and ownership is the authorization boundary.
- `account.accountLinking.disableImplicitLinking: true`: an unseen provider identity is never attached by matching email. Providers are linked only from settings by a signed-in session (`trustedProviders: ["github", "google"]`, `allowDifferentEmails: true`). When the user has a TOTP or passkey, `/link-social`, `/unlink-account` and the settings `deleteAccount` action require unlocked security settings, as `/change-email` does. `onAPIError.errorURL` is `/signin`; the settings link uses `errorCallbackURL: "/settings"`, and both pages name `account_not_linked` and `account_already_linked_to_different_user` explicitly.
- `User.email` is the security mailbox (security OTP, recovery mail, email verification), never a login key. It changes only through the settings `changeSecurityEmail` action → better-auth `changeEmail`, gated in `hooks.before` on `/change-email`: new address unused by another account, confirmation from the current mailbox before the new one is verified, and a security-settings unlock when the account has TOTP or a passkey. Super admins cannot change it. It is also the only destination for notification email.
- Disabling a user deletes all their sessions in the same database transaction. Direct `/api/auth/*` calls resolve the session and reject disabled accounts before invoking Better Auth; sign-out remains available.
- Sessions are resolved on every request with `auth.api.getSession()`; `requireAuth` (pages) / `requireApiAuth` (API) also require a completed profile (`hasActorUsername`).
- Effective role: `getActorContext` computes `actor.platformRole`. Power decisions use it, never `sessionUser.platformRole` (SEC-06).
  - Regular `admin`: effective `student` until `POST /api/admin-mode` finds a generation-bound TOTP/passkey proof; it then grants seven-day admin access for that session. The proof stays reusable for ten minutes after leaving admin mode.
  - Super admin: credential password then TOTP/passkey on every new session; admin access is granted directly and never via `/api/admin-mode`. OAuth sign-in/linking and passwordless passkey sign-in are rejected (`hooks.before` and the `account.create` database hook). Session and MFA proof expire 24 hours after the original password authentication, including across passkey session rotation.
  - Only a super admin may change, disable or delete another admin; self role change, self-disable and self-delete are rejected; actions go to `AdminAuditLog`.
- Step-up and factors (SEC-04): verified TOTP/passkey rows are the only configured-state source. Email OTP unlocks only the first setup when no factor exists. Unlocks last ten minutes and bind to session and `securityGeneration`. TOTP codes are single-use with a per-user attempt throttle. Failed better-auth results never create grants. Redis failure on privileged paths fails closed without destroying factors. A super admin's final factor cannot be removed.
- Recovery (super admin): password first, then a backup code or email OTP; revokes other sessions, deletes old factors, grants setup-only access. Backup codes and recovery OTP never grant admin access.
- Temporary exam sign-in: sessions carry an immutable `Session.examPassword` marker plus an `ExamCredentialSession` revision association checked on every request and direct Auth API call; missing provenance fails closed. Such sessions cannot change account security, link providers, manage CLI sign-ins or obtain registry credentials; accounts with any staff role are ineligible. Mail goes only to verified `User.email`; durable jobs carry IDs, never passwords. Lifecycle: [Exams — Temporary exam sign-in](../features/exams.md#temporary-exam-sign-in).
- CLI credentials (SEC-07, SEC-08; spec: [nojv CLI](../features/cli.md)): a bearer credential is accepted only by a contract operation marked `credentials`, else 403 `credential_not_accepted`; it must come with a valid `X-NOJV-Client` header (else 400 `client_required`) at or above `MIN_CLIENT_VERSION` or the unreleased `0.0.0` (else 426 `upgrade_required`), then passes the strict IP attempt limiter before database verification. Unknown, revoked or expired credentials and disabled owners get 401 with `WWW-Authenticate: Bearer`. While the owner has an active page-locked exam session every credential request gets 403 `exam_cli_forbidden`. An admin's credential acts with effective teacher permissions. There are no scopes; the owner's role and domain checks decide. Managing credentials needs a page proof on load and a fresh step-up on every mutation; approving or denying a device sign-in at `/device` always needs a factor and a fresh step-up, and an account without a factor is sent to enroll one. A password change, removing a passkey or a sign-in method, removing or resetting TOTP, an email change or disabling the account revokes the owner's active credentials and denies approved, unclaimed device requests in the same transaction (database trigger).

## Authorization

- Validate every input with Zod schemas from `@nojv/core`; use Prisma parameterized queries only.
- Course: `resolveCourseRole(platformRole, membership)` counts only an active membership (effective admin overrides); `canManageCourse` = admin/teacher/TA; `canManageMembers` = admin/teacher. Every course-manager check goes through `isCourseManager`, `getCourseRole` or `assertCourseManager` in `@nojv/application` (ASM-25). Grants come from a bound active membership or effective admin; `Course.ownerId`, creator fields and pending usernames are not grants. Creating or copying a course requires `canCreateCourse` (platform teacher/admin), enforced inside `createCourseRecord` and `copyCourse`. TAs may enroll and remove students (including pending roster identities) but cannot remove teachers/TAs, assign TA roles, change roles or correct pending usernames (ASM-05); owner and teacher protections are enforced inside the roster transaction.
- Roster rows (`CourseMembership` with `pendingUsername`) bind to a User only by a username that User already owns, under roster identity locks (ASM-04, SEC-03). Unbound rows grant no account access.
- Problems: authorize against the actor and the problem resource, not platform role alone.
  - Create (`canAuthorProblems`): admin, teacher, email-verified user, or active course staff. `special_env` additionally needs the admin-managed `canCreateAdvancedProblems` grant.
  - Read/edit content (`canProblemContentRead` / `canProblemContentEdit`): effective admin or owner; active teacher/TA of a course bound via `CourseProblem` for private problems only. Public originals grant no course co-edit; course archive removes edit but keeps read. Testcase reads, including the testcase ZIP download, use the read check (PRB-10).
  - Writes recheck in-transaction with `lockProblemForEdit`: Course rows in stable order, then the actor's memberships, `CourseProblem` rows, then Problem. Early upload checks do not replace this; a revoked upload must not commit.
  - Co-editing grants no ownership operations, public-publication consent, bundle export, cross-course sharing or access to unrelated submissions. Private reference solutions have their own read gate. See [Database — Problem Ownership](../architecture/DATABASE.md#problems).
- Submissions: `getSubmissionForActor` returns the actor's own submission (admins included for recovery) or a reference solution the actor may read; anything else is 404. Every student-readable result path goes through `sanitizeStudentResult` (SEC-12).
- Rejudge control accepts only `rejudge-` workflow IDs recorded with the caller as `triggeredByUserId`, or an admin (SEC-13).
- Plagiarism reports and sources: course staff for the target (`assertCanManagePlagiarism`).
- Problem posts (UI-05; spec: [Posts](../features/posts.md)): every post/comment/vote/report path resolves the context server-side with `resolveActiveContextForUser` and checks `canViewPosts`. While a contest, assignment or exam containing the problem is running for the user, both post types are closed, before any author exception. Otherwise discussions need sign-in; editorials need AC or an authored post on the problem. Admins bypass for moderation (`requireProblemPostAccess`).

## Content and Uploads

- User Markdown is sanitized with DOMPurify in `#lib/utils/markdown.ts`. KaTeX output is trusted only inside a per-render random nonce wrapper; never use author-controllable markup as a trust signal (SEC-10).
- Image uploads (`/api/problems/[id]/images` with problem-edit access and in-transaction recheck; `/api/uploads/image` for any signed-in user): file upload or explicit URL import, png/jpeg/gif/webp, ≤ 5 MiB, `detectImageMime(buffer)` magic bytes must match; the client `file.type` is never trusted alone. Keys are server-built. Permanent URL imports follow the same owner and quota checks as files.
- Active testcases, checker, interactor, workspace files and catalogued images share a 50 MiB per-problem budget. Each user's content/discussion images share a 50 MiB budget. Owner locks serialize capacity reservations; pending image writes count until confirmed cleanup. Binary replacements are checked by their net size change under the problem lock; same-size and shrinking replacements remain allowed at or above quota. Staged and retired binary versions are reclaimed through durable cleanup and its reader grace period, outside the active-content budget. Existing objects are inventoried before new writes and existing over-quota content remains readable. Forks copy image ownership references. Avatars are WebP, ≤ 1 MiB, magic-byte checked, with one current version and at most one pending/retired replacement; obsolete versions are reclaimed through durable cleanup.
- Bundles are ≤ 60 MiB uploaded, ≤ 50 MiB inflated, ≤ 200 entries and reject `..` and absolute paths (PRB-06). ZIP entry inflation is stopped and its upstream inflater destroyed immediately when the remaining byte budget is exceeded.
- Remote Markdown images and OAuth avatars (SEC-11): the sanitizer rewrites remote `src` to `/api/images/proxy` and strips `srcset`; `avatarSrc` also proxies third-party profile images. The relay requires authentication and writes no permanent storage. It accepts canonical HTTPS on 443 only (URL ≤ 2048 chars, no credentials), requires every DNS answer to be public (mixed answers fail), pins the validated address into the TLS request, revalidates each redirect (max 3), times out at 5 s, stops at 5 MiB, and accepts only magic-byte-verified png/jpeg/gif/webp (upstream MIME ignored). Responses use short private caching; errors never redirect upstream. Authors use explicit image import to preserve an external image permanently; raw remote Markdown URLs remain transient. Anonymous public profiles use initials for external avatars.
- `/docs/api` and `/api/openapi.json` are public by design; they hold no credentials and grant nothing.

## Exam and Contest Integrity

Behavior specs: [Exams](../features/exams.md), [Proctoring](../features/proctoring.md), [Contests](../features/contests.md).

- Exam IP whitelist, IP binding and page lock are server-side (ASM-19, ASM-20). During an active exam session `hooks.server.ts` runs the proctoring gate on exam paths and, with page lock enabled, on every page and `/api` request, and exam submissions and draft reads/writes recheck every denial reason independently of page lock; a failed active-exam lookup fails closed with 503. Exam entry begins at `startsAt` with no early-entry grace and runs the gate before creating a session, the first IP pin is a conditional write so concurrent first requests cannot both bind, [entry-attempt violations](../features/proctoring.md#violation-mode-and-logging) are committed before denial while background IP enforcement writes no violation, and every binding reset writes an `ip_reset` session event. Page lock also denies `/api/contests`, `/api/contests/*`, `/api/posts/*`, `/api/comments/*`, `/api/problems/[id]/posts`, `/api/courses/**`, `/api/assignments/**`, `/api/upcoming`, `/api/rejudges/**`, `/api/exams` and `GET /api/problems/[id]`. Contests have no IP or page gating.
- CLI participant block: a credential request never submits in, or lists submissions for, an exam or virtual-contest context, never reads a problem of a contest between its start and end unless the caller manages it, never registers for a running contest the caller does not manage, never asks an exam clarification, and reaches exam management only as course staff (403 `exam_cli_forbidden` / `contest_cli_forbidden`, `participant-block.ts`). The server cannot tell `nojv` from another program with the same headers; the block applies to every credential request (UI-25).
- Context-bound submissions and drafts must target a problem in that context (ASM-21).
- `/api/problems/[id]/judge-program` is `exam-scoped`: it grants the problem page's view access for the requested context, and a page-locked exam session reaches only that exam's problems. Students keep reading a judge program after an exam or contest ends while they can still view the problem.
- The submission cooldown, `max(activity submitCooldownSec, SUBMIT_COOLDOWN_MIN_SEC)` in every context (PRB-22), is checked in PostgreSQL under a `pg_advisory_xact_lock` keyed by context, user and problem (`packages/application/src/shared/submit-cooldown.ts`); sample runs and reference solutions are exempt.
- Code drafts: `CodeDraft` rows are owner-only via `/api/drafts`. Exam drafts can be written only during an active session on a running exam for a problem in it; during a session only that exam's drafts are reachable. Unacknowledged local edits are stored under `nojv:draft:v2:<userId>:…`, AES-GCM sealed with `HMAC-SHA256(BETTER_AUTH_SECRET, "code-draft:<userId>")` delivered only to that user's `(app)` layout, with the storage key as additional authenticated data. Legacy plaintext `nojv:draft:v1:` drafts are re-sealed for the first opener, except exam drafts, which are deleted on the first draft load in that browser and never adopted.

## Sandbox Isolation

Pipeline and Advanced Mode mechanics: [Judge Pipeline](../architecture/JUDGE_PIPELINE.md). Decisions: JDG-05, JDG-06, JDG-17 to JDG-23.

Baseline for every sandbox container (Docker args from the single builder in `args.ts`, golden-tested; K8s `securityContext` from `pod-spec.ts`):

| Control         | Docker                                                                                               | Kubernetes                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Capabilities    | `--cap-drop ALL`                                                                                     | `capabilities.drop: [ALL]`                                                               |
| Privilege       | `--security-opt no-new-privileges`                                                                   | `allowPrivilegeEscalation: false`                                                        |
| User            | `--user 10001:10001`                                                                                 | `runAsNonRoot: true`, uid/gid 10001                                                      |
| Root filesystem | `--read-only`; tmpfs `/tmp` 64m (compiler scratch when compiling), `/workspace` 128m, `nosuid,nodev` | `readOnlyRootFilesystem: true`                                                           |
| Host mounts     | `/submission` read-only; `/artifact`, `/outputs` only where the stage needs them                     | Payload via hash-verified ConfigMap shards into emptyDir (JDG-21, JDG-23)                |
| Network         | `--network none` (Advanced `service` mode: per-submission `--internal` network)                      | Namespace deny-all NetworkPolicy; Advanced per-submission policies                       |
| Resources       | `--cpus`, `--memory` = `--memory-swap`, `--pids-limit` (`SANDBOX_*` env)                             | Requests/limits, namespace ResourceQuota and LimitRange                                  |
| seccomp         | Docker default profile                                                                               | `seccompProfile: RuntimeDefault` + `gvisor` RuntimeClass (required by worker env schema) |
| Output capture  | 16 MB per stream (`createBoundedStringBuffer`)                                                       | same                                                                                     |

Seccomp posture: no custom profile. The runtime default already blocks high-risk syscalls (`kexec_load`, `bpf`, `userfaultfd`, `add_key`, …), and a custom allowlist would break language runtimes across toolchain upgrades. If a specific syscall must be blocked, extend the default profile incrementally.

Kubernetes requirements (JDG-20):

- The sandbox namespace enforces Pod Security `restricted` (enforce/audit/warn). Pods mount no service-account token.
- The worker refuses to start unless the `gvisor` RuntimeClass, a hardened smoke Pod and a NetworkPolicy enforcement probe succeed. A CNI that enforces NetworkPolicy is a hard dependency.
- Split identities: the judge worker's `sandbox-job-manager` role has only create/get/list/watch/delete on sandbox resources, plus `patch` on ConfigMaps for the testcase cache's annotations (JDG-23); the platform worker has only the registry-GC role (token unmounted when the registry is disabled). Never add update, Secret or cross-namespace access, or `patch` on any other resource.

Browser Test (JDG-15):

- The server never compiles or executes anything for Test. The student's program and the problem's checker or interactor run in the student's browser under WASM-OJ.
- Test receives only the problem's samples, which the statement already shows, and the judge program's source. Hidden testcases never leave the server (SEC-12).
- Students can read a judge program in DevTools; that is an accepted risk, and authors own judge programs that hold up when read ([Threat Model](THREAT_MODEL.md#authorization-and-data-exposure)).

Advanced Mode (JDG-16, JDG-17, SEC-14, PRB-12):

- Answers live only in the grade container, which has no egress on either backend and runs as uid 10001. The run container reaches at most one service sidecar; the service has no egress.
- `/output` crosses to grade only through `safeCopyTree` (symlinks and special files dropped, ≤ 100k scanned filesystem entries including directories and symlinks, ≤ 1 GiB). Docker's workspace watchdog uses the same entry and byte ceilings, stops scanning on overflow and fails closed on inspection errors other than concurrently removed paths. Kubernetes service readiness reads at most 64 KiB of logs per poll.
- Image refs must be digest-pinned and from `ADVANCED_IMAGE_ALLOWED_REGISTRIES`; authoring needs `canCreateAdvancedProblems`; publishing needs an accepted test run with the exact configured images.
- Registry (OPS-10): Docker token auth via `/api/registry/token` against hashed `RegistryCredential`s. Every human credential, admins included, can push/pull only `t/<username>/…`; judge pods use a pull-only account; `demo/…` is anonymous-pull; catalog and deletion use server-internal short-lived tokens.

## Infrastructure

- `docker-compose.yml` runs only local backing services, each published on `127.0.0.1`; no app services (OPS-01).
- GKE production preflight requires external Redis and object storage, Cloud SQL proxy, `networkPolicy.enabled` with private egress CIDRs, and the Cloud Armor ingress settings above.
- Public exact-path endpoints: `/api/livez` (`{ alive }`), `/api/readyz` (`{ ready }`), `/api/release` (tag and source SHA). They skip token auth, session loading, CSRF and rate limiting; request IDs and security headers still apply. Subsystem status is admin-only at `/api/admin/healthz`. Worker `/healthz` is cluster-internal.
- `apiHandler` returns only classified messages (Zod errors include issue paths); stack traces and internals are logged server-side only.
- If any secret appears in a committed file, rotate it immediately.

## Input Validation

| Input                  | Schema                                                  | Limits                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single-file submission | `submissionDraftSchema.sourceCode` (`sourceCodeSchema`) | 1–50,000 chars, not blank                                                                                                                                             |
| Multi-file submission  | `submissionDraftSchema.sourceFiles`                     | ≤ 200 files, ≤ 500,000 chars each, safe relative paths (each segment ≤ 255 UTF-8 bytes; no duplicate path and no path that is another file's directory); body ≤ 2 MiB |
| Custom run cases       | `runCaseSchema`                                         | ≤ 10 cases, ≤ 200,000 chars per field, sample-only runs                                                                                                               |
| Code draft             | `codeDraftSaveSchema`                                   | Same file limits as multi-file submission                                                                                                                             |
| Contest id             | `slugSchema`                                            | ≥ 3 chars, `[a-z0-9]+(-[a-z0-9]+)*`                                                                                                                                   |
| Problem statement      | problem schemas                                         | statement ≤ 12,000; input/output format ≤ 4,000                                                                                                                       |
| Testcase file          | `MAX_TESTCASE_FILE_BYTES`                               | ≤ 10 MiB UTF-8                                                                                                                                                        |
| Image upload           | multipart                                               | png/jpeg/gif/webp, ≤ 5 MB, magic bytes                                                                                                                                |
| Problem post           | `postSubmitSchema`                                      | title 1–200 (trimmed), content 10–50,000                                                                                                                              |
| Post comment           | `postCommentSubmitSchema`                               | 1–5,000, trimmed                                                                                                                                                      |
| Content report         | `contentReportSchema`                                   | reason 1–1,000                                                                                                                                                        |

## Dependency Advisories

CI runs `pnpm audit --audit-level high` as a blocking gate alongside CodeQL (OPS-13). There is no suppression list; lagging upstream ranges are pinned to patched versions through `overrides` in `pnpm-workspace.yaml`. Review monthly and drop overrides once upstreams ship the fix.

The web app uses SvelteKit v3 with the upstream fixes for enhanced-form open
redirects and prerender header injection. The request hook also rejects parsed
pathnames starting with `//` before auth and route resolution (SEC-16). Private
environment variables are explicitly declared without the public flag in
`apps/web/src/env.ts`; only `PUBLIC_APP_VERSION` is exposed to browser code.

## Review Expectations

Flag for security review when a change:

- Adds or modifies authentication, sessions, step-up or authorization logic
- Changes sandbox isolation, sandbox RBAC, NetworkPolicy or the registry
- Adds an API route that handles user input, or marks a contract operation as accepting CLI credentials
- Touches exam or contest integrity (IP rules, page lock, cooldown, drafts)
- Changes upload, storage, Markdown sanitizing or the image proxy
- Changes edge trust (Cloudflare, Cloud Armor, tunnel, ingress, service type)
- Adds an environment variable that carries a secret

## Related Docs

- [Threat Model](THREAT_MODEL.md)
- [Judge Pipeline](../architecture/JUDGE_PIPELINE.md)
- [Deployment Guide](DEPLOYMENT.md)
- [Reliability Invariants](RELIABILITY.md)
- [Security decisions](../decisions/security.md)
