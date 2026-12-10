# Feature: Login and Security Verification

Acceptance spec for security factors, the security-settings unlock, admin mode, super-admin first login and recovery, and the CLI sign-ins page. Decisions: SEC-04 (step-up uses an enrolled factor; MFA state derives from factors), SEC-05 (admin elevation, stricter super-admin login), SEC-07 (CLI credentials), SEC-08 (step-up for CLI sign-in management). Threats and controls: [Security](../operations/SECURITY.md).

## Key code

- `packages/application/src/api-token/step-up.ts` — proof, admin-mode and super-admin TTLs, session markers
- `packages/application/src/api-token/security-settings.ts` — factor mutations and the settings unlock
- `packages/application/src/api-token/lifecycle.ts` — CLI credential creation, listing, revocation and verification
- `apps/web/src/lib/server/step-up.ts`, `step-up-handoff.ts`, `totp-enrollment.ts`, `admin-signin-state.ts`, `super-admin-password-proof.ts`, `passkey-request-proof.ts`, `cli-step-up.ts`
- Routes: `apps/web/src/routes/(auth)/admin-signin/`, `apps/web/src/routes/(app)/settings/`, `apps/web/src/routes/(app)/account/cli/`

## State model

- A verified TOTP row or a passkey is a security factor; their presence is the only source of configured state.
- Security proofs are bound to the session and the current `securityGeneration`; stale or unavailable Redis state fails closed.
- Email OTP unlocks first-factor setup only when no factor exists. Backup codes and recovery email OTP are recovery credentials, never admin second factors.

## Acceptance criteria

### Security settings

- No factor: verifying the account email OTP unlocks security settings for 10 minutes.
- Existing factor: verifying TOTP or a passkey unlocks settings for 10 minutes.
- While unlocked, the user may add, replace or remove factors and regenerate backup codes without a password or another code. Each mutation rebinds the remaining window to the new generation.
- With a factor, linking or unlinking GitHub/Google and deleting the account require the unlock; without one they proceed without it.
- TOTP replacement keeps the old factor until a code from the new QR succeeds, then commits the encrypted secret and backup codes atomically.
- A regular account may remove its last factor; a super admin cannot, through the UI or server calls.

### Admin access

- A regular admin signs in normally and stays an effective student until entering admin mode. A fresh TOTP/passkey proof allows entry and re-entry for 10 minutes; admin mode lasts at most 7 days. Leaving admin mode keeps the unexpired proof.
- A super admin signs in with the credential password and then TOTP or passkey, gets admin access directly, and follows a same-origin `returnTo` (default `/admin`).
- Super-admin OAuth sign-in or linking, passwordless passkey sign-in and `/api/admin-mode` are rejected. Session rotation cannot extend the 24-hour limit measured from password authentication.

### First login and recovery

- A pending super admin follows one `/admin-signin` flow: temporary password, new password, factor choice, factor confirmation, `/admin`. The temporary password may stay in page memory during the flow but is never persisted across refresh.
- Until the password is changed and session MFA completes, super-admin page requests redirect to that flow and API requests return 403.
- Recovery verifies the password first, then one backup code or email OTP. It revokes other sessions, removes old factors and grants setup-only access, which cannot reach admin routes. Confirming a new TOTP or passkey restores super-admin MFA and admin access.

### CLI sign-ins

CLI sign-ins replace the former API tokens; every token issued before them was revoked by the migration that introduced them. Using a credential: [nojv CLI](cli.md).

- Given a user without a TOTP or passkey factor opens `/account/cli`, then they are sent to factor setup and return there afterwards. Given a factor but no page proof for this session, then they go to `/account/cli/verify`; a verified factor unlocks the page for an hour.
- Given the page is unlocked, then it lists one row per credential, whether from a browser sign-in or a pasted token, with its name, status (active, expired or revoked), creation and expiry dates, and last use, IP and client version.
- Given the user creates a token with a device name and an expiry of 30, 90 or 365 days, or signs out a row, then the action requires a fresh step-up (10 minutes) even when the page is unlocked. A created token is shown once.
- A credential carries no scopes: it grants what the account may do in `nojv`, never admin mode.
- Temporary exam-password sessions cannot complete the page's verification, create or revoke credentials, or query `/api/api-token-access`.

## Test ownership

- Unit: factor-derived state, 10-minute TTL, generation invalidation, final-factor rule, regular/super access resolution; CLI sign-ins page and action gates (`cli-sign-ins-step-up-gate.test.ts`), credential verification (`api-token-lifecycle.test.ts`).
- Integration: pending-TOTP replacement, passkey gates, OAuth/passwordless blocking, recovery authority, Redis failure, concurrent removal.
- E2E: first and later super-admin login, regular-admin re-entry, TOTP copy, final-factor UX, recovery, expiry; factor enrollment and step-up before CLI sign-in management (`api-token-step-up.test.ts`).
