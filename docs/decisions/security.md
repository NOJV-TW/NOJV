# Authentication and security decisions

Durable decisions for identity, sign-in, MFA and step-up, admin privilege, CLI credentials, request-boundary hardening, data exposure and Advanced-mode output capture. Sandbox isolation lives in judge.md. Read the relevant entries before planning a change here; a change that contradicts an entry must say so and update or replace the entry in the same PR. Current mechanics live in [Security](../operations/SECURITY.md) and [Threat Model](../operations/THREAT_MODEL.md).

### SEC-01 Third-party login only; no public sign-up; admins bootstrapped from env

**Decided:** 2026-04 · **Source:** [2026-04-30-functional-gaps](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-30-functional-gaps.md), [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md), [2026-06-11-post-audit-next-phase](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-11-post-audit-next-phase.md)

Users sign in with GitHub or Google. Email/password sign-up is disabled everywhere (`disableSignUp: true`); admins are credential accounts created once by `db:bootstrap-admin` from env (all values required in production, password ≥12 chars, never overwritten) and forced through `mustChangePassword`. The demo seed refuses production without `ALLOW_PROD_SEED`. This keeps production credentials out of source and closes open registration.

- Rejected: self-serve password reset; an OAuth allow-list for admins; bulk user/problem import, bulk session release and zip export (unrequested).
- Rule: no public email/password registration or password reset without a product decision.
- Rule: no production credential may be derivable from source or SQL.
- Code: `apps/web/src/lib/auth.server.ts`, `packages/db/prisma/bootstrap-admin.ts`, `packages/db/prisma/seed.ts`

### SEC-02 Provider accounts are the login identity; linking is explicit; `User.email` is the security mailbox

**Decided:** 2026-06 · **Source:** [2026-06-24-passwordless-stepup-2fa](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-24-passwordless-stepup-2fa.md), [2026-09-18-identity-hardening](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-09-18-identity-hardening.md), [2026-09-08-email-change-review-fixes](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/superpowers/plans/2026-09-08-email-change-review-fixes.md), [2026-07-07-admin-account-ux-overhaul](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-admin-account-ux-overhaul.md), [#618](https://github.com/NOJV-TW/NOJV/pull/618)

Implicit email linking is disabled; a signed-in user links GitHub/Google from settings, and linking, unlinking and self-delete require unlocked security settings when the user has an enrolled factor. `User.email` never selects, merges or creates an account; it receives only security mail and changes only via the gated `changeSecurityEmail` action confirmed from the current mailbox. School mailboxes are recycled, so email-based linking would hand one student's account to the next.

- Rejected: email-based auto-linking (earlier "safe" claim retracted); account merging (deferred); the old `changeEmail` flow, effectively an arbitrary-email sign-in — replaced by `changeSecurityEmail`.
- Rule: all mail goes to `User.email`: security OTPs, recovery, temporary exam passwords and notifications.
- Rejected: a separate notification address. Saved unverified, a typo silently lost mail; verified by link, a stolen session could still point it at an attacker inbox and receive later exam passwords.
- Rule: the step-up gate on linking, unlinking and self-delete matches `changeSecurityEmail`: users without a factor proceed as before. No link notification is sent.
- Rule: an identity held by another account is blocked; unlinking the last login method is refused; OAuth errors land on `/signin` naming `account_not_linked`/`account_already_linked_to_different_user`.
- Rule: HTML-escape user-controlled addresses in mail; email actions stay behind `withRateLimit`.
- Code: `apps/web/src/lib/auth.server.ts`, `apps/web/src/routes/(app)/settings/+page.server.ts`

### SEC-03 `User.username` is the only handle; only school verification assigns a student ID

**Decided:** 2026-04 · **Source:** [2026-04-16-account-edit-name-username](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-16-account-edit-name-username.md), [2026-09-15-username-identity-boundary](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-09-15-username-identity-boundary.md), [2026-04-14-course-experience-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-14-course-experience-redesign.md), [2026-09-18-identity-hardening](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-09-18-identity-hardening.md)

Onboarding sets a unique general username and rejects reserved student-ID formats; explicit school verification in settings replaces it with the student ID and records `schoolEmail`/`schoolVerifiedAt` as audit. Verified status derives from the username format, so verified users cannot rename. Sign-in, email change and linking never change the username. Email-derived inference had overwritten usernames and broken OAuth callbacks.

- Rejected: a separate `handle` column; inferring usernames from school email; keying verification on `schoolEmail`; email editing here and an "unverify" flow. Earlier: placeholder `pending_first_login` Users for invited handles (2026-04) — replaced by `CourseMembership.pendingUsername`.
- Rule: `isReservedUsername` names are obtainable only through school verification; renaming a verified user throws `VERIFIED_LOCKED`.
- Rule: roster binding happens only by a username the user already owns; membership identity and merge rules are ASM-04 in assessments.md.
- Code: `packages/application/src/user/mutations.ts`, `packages/core/src/reserved-username.ts`, `packages/db/prisma/schema/course.prisma`

### SEC-04 Step-up uses an enrolled factor; MFA state derives from factors

**Decided:** 2026-06 · **Source:** [2026-06-24-passwordless-stepup-2fa](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-24-passwordless-stepup-2fa.md), [2026-06-23-api-token-step-up-2fa-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-23-api-token-step-up-2fa-design.md), [2026-09-04-admin-mfa-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-09-04-admin-mfa-redesign.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md)

Sensitive actions are unlocked by the user's own TOTP or passkey, identical for Google and GitHub, with backup codes for recovery. "MFA configured" means a verified factor row exists. Unlocks last ~10 minutes and are bound to the session and `securityGeneration`. Email OTP (sha256, 5 attempts) may unlock only the first setup when no factor exists. GitHub cannot force re-login, and a separate-device factor beats an email open in the same browser.

- Rejected: OAuth `prompt=login` (Google-only); email OTP as everyday step-up; a global `session.freshAge`; a `twoFactorActivated` switch that drifted from real factors. Earlier: peppered email OTP (06-23), then a confirm link (06-24) — replaced by the capped first-setup OTP. Earlier: `session.cookieCache` (2026-07) — reverted so revocation holds on every request.
- Rule: backup codes and email OTP grant recovery or setup only, never admin access.
- Rule: TOTP codes are single-use (Redis dedupe) with a per-user attempt throttle; verify via better-auth, never a home-grown TOTP check.
- Rule: Redis errors on privileged paths fail closed without destroying factors; failed auth results never create grants.
- Code: `apps/web/src/lib/server/step-up.ts`, `packages/application/src/api-token/security-settings.ts`, `packages/redis/src/keys.ts`

### SEC-05 Admin privilege starts only at explicit elevation; super admins have a stricter login

**Decided:** 2026-07 · **Source:** [2026-07-20-security-hardening](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-20-security-hardening.md), [2026-07-24-auth-rate-limit-admin-mode](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-24-auth-rate-limit-admin-mode.md), [2026-07-24-step-up-verification-modal](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-24-step-up-verification-modal.md), [2026-09-04-admin-mfa-redesign](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-09-04-admin-mfa-redesign.md), [2026-09-07-admin-signin-corrections](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-07-admin-signin-corrections.md)

Regular-admin sessions stay de-elevated until admin mode is granted with a fresh factor; `/api/admin-mode` answers 200 `{ active: false, verificationRequired: true }` (expected, not an error) and the shared step-up dialog reuses the existing verification action. Super admins sign in with password plus TOTP/passkey every session, get admin access directly, expire after 24h, and cannot use OAuth or passwordless passkey entry.

- Rejected: a second verification protocol for the modal; 403 for missing step-up.
- Rule: never activate admin mode without a valid fresh factor; callers navigate only when `active` is true.
- Rule: a super admin never loses their final factor, even under concurrent removal.
- Rule: pending sign-in recovers only from better-auth's signed cookie plus the live verification record; missing/expired/forged challenges fail closed. Fix sign-in flows without changing the role model.
- Code: `apps/web/src/lib/server/api/router/account.ts` (`setAdminMode`), `apps/web/src/routes/(auth)/admin-signin/+page.server.ts`

### SEC-06 Admin hierarchy is server-enforced, deliberate and audited

**Decided:** 2026-04 · **Source:** [2026-04-11-admin-users-ux-refinement-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-11-admin-users-ux-refinement-design.md), [2026-07-07-admin-account-ux-overhaul](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-admin-account-ux-overhaul.md), [Security remediation PR #628](https://github.com/NOJV-TW/NOJV/pull/628)

The UI never shows "super admin"; only a super admin may disable, delete or change another admin. Role changes are explicit edit → pick → save, with `ConfirmDialog` for high-risk changes and disabling. Important actions are written to `AdminAuditLog`. A single mis-click once changed platform roles, and hiding a control is not enforcement.

- Rejected: auto-submitting role `<select>`; badge-as-button role editing.
- Rule: the server rejects self role change, self-disable and self-delete.
- Rule: power decisions use the effective `actor.platformRole`, never the stored session role. Disabling a user atomically revokes all sessions; direct Auth API calls reject disabled users before dispatch.
- Code: `packages/application/src/user/mutations.ts`, `apps/web/src/routes/(app)/admin/users/+page.server.ts`, `packages/db/prisma/schema/ops.prisma`

### SEC-07 CLI credentials: hashed bearer secrets for `nojv` sign-in, accepted only by contract operations marked for the CLI

**Decided:** 2026-06, revised 2026-12 · **Source:** [2026-06-09-api-token-auth](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-09-api-token-auth.md), [2026-06-24-passwordless-stepup-2fa](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-24-passwordless-stepup-2fa.md), [Security remediation PR #628](https://github.com/NOJV-TW/NOJV/pull/628), [PR #694](https://github.com/NOJV-TW/NOJV/pull/694)

A credential (`nojv_live_<prefix>.<secret>`, stored as prefix plus `sha256` hash, mandatory expiry) is a sign-in for `nojv` (ENG-05), obtained by browser authorization or by pasting a token from the account page, modelled on `hf auth login`. Both grant the same thing: what the account may do in `nojv`. There are no scopes; an operation accepts credentials or it does not (`credentials` in the contract meta, read through `findApiOperation`), and the owner's role and domain object checks decide the rest. Browser authorization follows the RFC 8628 device flow: pending requests are `DeviceAuthorization` rows with the device code stored as a `sha256` hash, a 15-minute expiry, eight-letter user codes from a consonant-only alphabet, single-use exchange, and a 30-day credential. A credential request must also identify a supported client with `X-NOJV-Client`. Participants cannot use a credential for a running exam or contest (`exam_cli_forbidden`, `contest_cli_forbidden`); the server enforces this for every credential request, whatever program sends it. The migration that removed scopes revoked every existing token, so no restricted token was silently widened.

- Rejected: Earlier: selectable per-token scopes checked after a hand-maintained method/path whitelist in `acl.ts` (2026-06) — replaced by the contract flag and one grant. Earlier: HMAC with `API_TOKEN_PEPPER` — removed as redundant for 256-bit secrets (CodeQL `js/insufficient-password-hash` is a false positive).
- Rejected: implicit credential access for documented routes; never-expiring credentials; keeping pending device authorizations in Redis (Redis holds only rebuildable state, DAT-10; the rows give conditional single-use transitions and record who decided); admin elevation through a credential (an admin's credential acts with teacher permissions, SEC-05); a per-assignment switch to disable CLI submission (a student can paste the same code into the browser).
- Rule: appearing in docs does not grant credential access; an operation accepts credentials only when the contract marks it, and every other request with a bearer credential gets 403 `credential_not_accepted`. Bearer attempts consume a strict IP rate limit before the credential lookup.
- Rule: a credential request without a valid `X-NOJV-Client` header gets 400 `client_required`; a version below `MIN_CLIENT_VERSION` gets 426 `upgrade_required`, except the unreleased `0.0.0` of a build from source (ENG-10).
- Rule: requests with a bearer credential skip the CSRF checks (they carry no cookies); a valid `X-NOJV-Client` header satisfies the custom-header requirement in place of `X-Requested-With: fetch`, which the anonymous device-flow endpoints rely on.
- Rule: while the owner has an active page-locked exam session, every credential request is refused; a credential never submits in an exam or virtual-contest context, never reads or submits a problem of a running contest the caller does not manage, never registers for a running contest the caller does not manage (registering before the start is allowed; withdrawing after the start is refused for everyone), never asks an exam clarification, and reaches exam management only as course staff.
- Rule: CLI writes use the shared write rate limiter; no separate CLI quota.
- Rule: no pepper for high-entropy secrets; low-entropy secrets need attempt caps and TTLs.
- Code: `packages/core/src/api/`, `apps/web/src/hooks.server.ts` (`authenticateApiToken`), `apps/web/src/lib/server/api/participant-block.ts`, `packages/application/src/api-token/lifecycle.ts`, `packages/application/src/api-token/device.ts`

### SEC-08 CLI sign-in management requires fresh step-up on every action

**Decided:** 2026-06, revised 2026-12 · **Source:** [2026-06-23-api-token-step-up-2fa-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-23-api-token-step-up-2fa-design.md), [2026-06-23-api-token-step-up-2fa-implementation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-23-api-token-step-up-2fa-implementation.md), [PR #694](https://github.com/NOJV-TW/NOJV/pull/694)

The account page "CLI sign-ins" (`/account/cli`, formerly "API tokens") lists one row per device or pasted token. Viewing it needs a factor and a page proof; creating a token or signing out a row needs a fresh step-up (SEC-04) on every action; users without a factor are sent to enroll. Approving or denying a browser sign-in at `/device` always needs a factor and a fresh step-up; an account without a factor is sent to enroll one and returned to the same code. A stolen session must not mint long-lived bearer credentials, and load-only checks are bypassable by direct POST.

- Rejected: `trustDevice`; per-credential step-up; step-up to use a credential (bearer by design); managing credentials from the CLI itself.
- Rejected: session-only `/device` approval for accounts without a factor (2026-12) — a stolen session could mint a 30-day credential.
- Rule: the verify route itself never requires step-up (redirect loop); it returns only to `/account/cli`, a `/device` path, or `/admin` for admin mode.
- Rule: temporary exam-password sessions can never manage CLI sign-ins.
- Rule: a password change, removing a passkey or a sign-in method, removing or resetting TOTP, an email change or disabling the account revokes the user's active credentials and denies their approved, unclaimed device requests in the same transaction (database triggers `revoke_cli_credentials_on_security_event`); adding a factor or linking a sign-in method, using a backup code, a role change and registry credential rotation do not, since permissions are checked on every request.
- Rejected: revoking on every `securityGeneration` bump (adding a passkey, linking Google or rotating a registry credential would sign out every CLI device).
- Code: `apps/web/src/routes/(app)/account/cli/+page.server.ts`, `apps/web/src/routes/(app)/device/+page.server.ts`, `apps/web/src/lib/server/cli-step-up.ts`, `apps/web/src/lib/server/api/router/account.ts` (`cliAccess`), `packages/db/prisma/migrations/20261209130000_revoke_cli_credentials_on_security_change/`

### SEC-09 Client IP comes only from the trusted edge

**Decided:** 2026-03 · **Source:** [2026-03-20-page-lock-ip-lock-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-03-20-page-lock-ip-lock-design.md)

One helper resolves the client IP for IP locks and rate limits. In production it trusts only `cf-connecting-ip` and returns 403 if missing or invalid; `x-dev-ip` works only outside production. IP locks are only as trustworthy as the IP they check.

- Rejected: Earlier: `x-forwarded-for` → `x-real-ip` → remote address (2026-03) — spoofable, replaced by the edge header.
- Rule: never read `x-forwarded-for` or `x-dev-ip` in production.
- Code: `apps/web/src/lib/server/shared/client-ip.ts`

### SEC-10 Markdown trust is nonce-based; body limits count streamed bytes

**Decided:** 2026-06 · **Source:** [2026-06-12-full-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-12-full-audit-remediation.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md), [Security remediation PR #628](https://github.com/NOJV-TW/NOJV/pull/628)

KaTeX output is wrapped with a per-render random nonce and DOMPurify keeps `style` only inside that subtree. Contract operation bodies pass through the bounded stream in `apps/web/src/lib/server/api/handler.ts`, which counts bytes while streaming and returns 413 regardless of `content-length`. Small multipart uploads and credential forms use the same bounded reader before FormData parsing; Auth API bodies are capped before username parsing. Upload MIME is checked by magic bytes. A forgeable `katex` class allowed CSS injection, and chunked bodies bypassed header checks.

- Rejected: trusting author-controllable class names; header-only size checks.
- Rule: never use author-controllable markup as a trust signal.
- Code: `apps/web/src/lib/utils/markdown.ts`, `apps/web/src/lib/server/shared/api-handler.ts`

### SEC-11 Third-party Markdown images go through a same-origin SSRF-safe proxy

**Decided:** 2026-07, revised 2026-10 · **Source:** [2026-07-20-markdown-image-proxy](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-20-markdown-image-proxy.md), [#628](https://github.com/NOJV-TW/NOJV/pull/628)

The DOMPurify hook rewrites remote `img src` to `/api/images/proxy` at render time and strips `srcset`. The authenticated relay fetches over HTTPS:443 with pinned all-public DNS, bounded redirects/time/size, and accepts only PNG/JPEG/GIF/WebP by magic bytes. It writes no permanent objects and uses short private browser caching. Authors explicitly import a URL through the image-upload flow when they need a permanent copy; the copy consumes their problem or user budget (PRB-05, PRB-06). CSP `img-src` excludes arbitrary HTTPS so a missed rewrite fails closed. Readers' browsers never contact third-party hosts.

- Rejected: direct third-party loads (previous accepted privacy leak); redirecting to upstream on failure; anonymous GET requests populating an unlimited permanent S3 cache.
- Rule: never trust upstream Content-Type; require authentication and bound remote fetches before contacting the host. Raw remote Markdown links remain transient; permanent import is an author action.
- Rule: third-party OAuth avatars render through the proxy too (`avatarSrc`); site-wide COEP `require-corp` blocks a direct load when the host sends no CORP header, as Google does, and CSP `img-src` no longer lists `*.googleusercontent.com`.
- Rule: anonymous public-profile readers see initials for external avatars; owned uploaded avatars remain publicly readable.
- Code: `apps/web/src/routes/api/images/proxy/+server.ts`, `packages/storage/src/images.ts`, `apps/web/vite.config.ts`, `apps/web/src/lib/utils/avatar-src.ts`

### SEC-12 Graded testcase data never reaches non-staff

**Decided:** 2026-05 · **Source:** [2026-05-12-submission-detail-redesign-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-12-submission-detail-redesign-design.md), [2026-05-27-submission-unification-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-27-submission-unification-design.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md)

No view shows expected output or diffs. Students see per-case stdout/stderr only on sample runs (`sampleOnly`); graded cases show verdict, time and memory only. Every student-readable submission path runs `sanitizeStudentResult`, which drops `staffFeedback` from every case and `stdout`/`stderr` from non-sample `caseResults` and `subtaskResults`. An echo-stdin submission leaked hidden inputs through raw JSON even though the UI hid them.

- Rule: never render expected output; every new student-facing result endpoint goes through the sanitizer; the verdict sanitizer fails closed.
- Code: `packages/application/src/submission/scoring.ts`, `apps/web/src/lib/components/features/submission/CaseResultGrid.svelte`

### SEC-13 Rejudge control accepts only rejudge workflows owned by the caller or an admin

**Decided:** 2026-06 · **Source:** [2026-06-12-full-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-12-full-audit-remediation.md), [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md)

Cancel/progress accept only workflow IDs prefixed `rejudge-` that match a recorded rejudge dispatch whose `triggeredByUserId` is the caller, or an admin; unknown or non-rejudge IDs are 404 and other callers 403. Other workflow IDs are predictable, and students could cancel their own judge to dodge the daily attempt limit.

- Rejected: treating a workflow ID as a capability token (the earlier rejudge-ops design returned the ID to the starter as one).
- Rule: never pass a URL-supplied workflow ID to Temporal without prefix and ownership checks; the application layer reaches Temporal only through the orchestration adapter.
- Code: `packages/application/src/submission/rejudge-control.ts`

### SEC-14 Advanced-mode `/output` capture never dereferences student paths

**Decided:** 2026-06, revised 2026-10 · **Source:** [2026-06-14-advanced-judge-run-grade-split-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-14-advanced-judge-run-grade-split-design.md), [#628](https://github.com/NOJV-TW/NOJV/pull/628)

Run output is copied host-side by `safeCopyTree` (lstat first, drop symlinks and special files, cap ≤100k scanned filesystem entries and 1 GiB, overflow = SE); on Kubernetes a transfer sidecar applies the same gate into a per-submission PVC mounted read-only by the grade Job. Directories and skipped symlinks consume the entry budget so they cannot bypass inode or traversal limits. Docker's watchdog fails closed on inspection errors except concurrently removed paths. A symlink like `output/x → /answers/secret` would leak answers into grading.

- Rejected: in-container `tar --dereference` (puts the security step in a TA image); pod-log/ConfigMap transfer (1 MB limit).
- Rule: Docker and Kubernetes gates stay behavior-identical (parity test); watchdogs count every filesystem entry as well as regular-file bytes.
- Code: `apps/worker/src/sandbox/docker/advanced-mode-executor.ts`, `apps/worker/src/sandbox/kubernetes/advanced-executor.ts`

### SEC-15 Withdrawn: server-judged Test ran only problem samples, from server-side data

**Decided:** 2026-10, withdrawn 2026-10 · **Source:** [#641](https://github.com/NOJV-TW/NOJV/pull/641), [#645](https://github.com/NOJV-TW/NOJV/pull/645)

Withdrawn 2026-10 (#645): Test no longer judges anything on the server (JDG-15). The rule kept private judge programs from becoming an oracle for client-supplied cases; judge programs are now readable by students, so the browser judges a student's interactive cases with the real interactor. Test still never receives non-sample testcase data (SEC-12).

### SEC-16 Reject double-slash request paths before authentication

**Decided:** 2026-10 · **Source:** [#659](https://github.com/NOJV-TW/NOJV/pull/659)

The request hook returns 400 when the parsed pathname starts with `//`, before
authentication or route resolution. This applies the upstream workaround for
[SvelteKit enhanced-form open redirects](https://github.com/advisories/GHSA-pfhg-q3qv-9q6r)
as defense in depth alongside the SvelteKit v3 package fix.

- Rejected: deferring the v3 migration with two known advisories; allowing protocol-relative action paths; suppressing advisories to present a clean audit.
- Rule: reject the path instead of redirecting it or stripping its leading slash.
- Code: `apps/web/src/hooks.server.ts`, `tests/unit/web/health-probes.test.ts`

### SEC-17 The API reference self-hosts a pinned Scalar bundle under a route CSP

**Decided:** 2026-12 · **Source:** [#712](https://github.com/NOJV-TW/NOJV/pull/712)

`/docs/api` is a `+server.ts` endpoint, so `kit.csp` never reached it, and it
imported the unpinned Scalar build from jsDelivr. A compromised release or CDN
would have run as same-origin script for signed-in users. The route now imports
`@scalar/api-reference/dist/browser/standalone.js?url`, pinned to an exact
version, so Vite emits the bundle as a content-hashed `/_app/immutable/` asset.
The package's `exports` map hides that file, so `vite.config.ts` and the unit
Vitest project alias the specifier to the resolved path. The route sends its
own CSP: `script-src 'self'` plus hashes of its inline scripts, computed from
the emitted HTML, and `connect-src 'self'`. Scalar telemetry, MCP, the agent,
the developer tools and the hosted-client button are off.

- Rejected: keeping jsDelivr with a pinned version (the page still trusts a third-party origin, and the HTML would need a CSP allowing it); adding Scalar as a runtime dependency (its Vue dependency tree would ship in the web image); copying the bundle to a fixed `static/vendor/` path at build time (no immutable caching, so a Scalar bump could pair a stale bundle with new config; every load costs an Edge Fallback Worker request; and the generated file fell inside ESLint and supply-chain scans).
- Rule: an endpoint that returns HTML sets its own CSP; the docs page fetches nothing from third-party origins.
- Code: `apps/web/src/routes/docs/api/+server.ts`, `apps/web/vite.config.ts`, `tests/unit/web/api-docs-theme.test.ts`

### SEC-18 In-cluster Redis requires a password and admits only app Pods

**Decided:** 2026-12 · **Source:** [#713](https://github.com/NOJV-TW/NOJV/pull/713)

Single-machine Redis had no password and namespace `nojv` had no ingress policy, so any Pod in the cluster could read or forge rate-limit counters, step-up and TOTP state, admin mode and pub/sub nudges. The chart admits only the web, judge-worker and platform-worker Pods to the in-cluster Redis on port 6379 (`redis.networkPolicy.enabled`, on in single-machine) and, once an operator creates the Secret and sets `redis.auth.existingSecret`, starts Redis with `requirepass` from it; until then single-machine Redis has no password (open gap in the [threat model](../operations/THREAT_MODEL.md#open-gaps)). With auth on, the chart builds `REDIS_URL` for the in-cluster Service and inserts the password by dependent env expansion, so the application code and its env schemas are unchanged and the password lives in one Secret. The password reaches `redis-server` on stdin, so it is not in the process arguments.

- Rejected: copying the password into the runtime Secret's `REDIS_URL` as well (two copies drift on rotation); a `REDIS_PASSWORD` variable read by `@nojv/redis` (touches every client and env schema for what ioredis already parses from the URL); `optional: true` on the Secret reference (a later-created Secret would leave clients authenticating against a server without `requirepass`); naming the Secret in `values-single-machine.yaml` (a release before the Secret exists would stop Redis, whose Deployment uses `Recreate`); ingress policies for MinIO, Versity, the registry or CNPG (more consumers, including the registry's public route, hooks and the CNPG operator in another namespace).
- Rule: the password is URL-safe hex; rotating it restarts Redis and every client together.
- Rule: a new Pod that talks to Redis must be added to the `nojv-redis-ingress` allow-list.
- Code: `infra/charts/nojv/templates/redis.yaml`, `infra/charts/nojv/templates/_helpers.tpl`, `tests/unit/infra/redis-auth.test.ts`
