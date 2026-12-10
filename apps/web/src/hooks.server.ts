import "#lib/server/otel.js"; // Must stay first for auto-instrumentation.
import { error, redirect } from "@sveltejs/kit";
import type { Handle, HandleServerError } from "@sveltejs/kit/hooks";
import "#lib/server/domain-orchestration.js";
import "#lib/server/mailer-startup.js";
import type { SessionUser } from "@nojv/core";
import {
  CLIENT_HEADER,
  MIN_CLIENT_VERSION,
  findApiOperation,
  isClientVersionSupported,
  parseClientHeader,
} from "@nojv/core/api";
import {
  apiTokenDomain,
  HttpError,
  examDomain,
  proctoringDomain,
  adminAccessPrincipal,
  isSuperAdminSessionExpired,
  resolveAdminAccess,
  revokeAdminAccess,
} from "@nojv/application";

import { getAuth } from "#lib/auth.server.js";
import { isExamPasswordSecurityRequest } from "#lib/server/exam-password-policy.js";
import { createLogger } from "#lib/server/logger.js";
import { m } from "#lib/paraglide/messages.js";
import { paraglideMiddleware } from "#lib/paraglide/server.js";
import {
  getActiveExamContext,
  isExamEntryAttempt,
  isAllowedPathForExam,
  isExamForbiddenApiRequest,
  resolveExamGateDenial,
  type ActiveExamContext,
} from "#lib/server/exam-lock.js";
import { getWebEnv } from "#lib/server/env.js";
import { healthProbeKind, isPublicSystemPath } from "#lib/server/health-probes.js";
import { consumeStepUpHandoff } from "#lib/server/step-up-handoff.js";
import {
  apiRequestDuration,
  healthProbeDuration,
  statusClass,
  thrownStatus,
  type ApiRequestLabels,
  type HealthProbeLabels,
} from "#lib/server/metrics.js";
import { classifyError, classifyRequestError } from "#lib/server/shared/handle-action-error.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";
import {
  authRateLimiter,
  apiTokenAuthRateLimiter,
  examSignInRateLimiter,
  examSignInRateLimitKey,
  signInRateLimiter,
  type RateLimitResult,
} from "#lib/server/shared/rate-limiter.js";
import { readBodyWithinLimit } from "#lib/server/shared/api-handler.js";
import { problemResponse } from "#lib/server/api/problem.js";
import {
  deriveRequestId,
  enforceCsrf,
  setSecurityHeaders,
} from "#lib/server/hooks/request-security.js";
import { isProfileExempt, stripLocalePrefix } from "#lib/server/hooks/route-paths.js";

getWebEnv();

const processLogger = createLogger("process");
const errorLogger = createLogger("handle-error");
const examLockLogger = createLogger("exam-lock");

process.on("unhandledRejection", (reason) => {
  processLogger.warn("Unhandled promise rejection", {
    err: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

process.on("uncaughtException", (err) => {
  processLogger.error("Uncaught exception — exiting", {
    err: err.message,
    stack: err.stack,
  });
  process.exit(1);
});

function denyExamGate(opts: {
  cleanPath: string;
  requestId: string;
  status: number;
  message: string;
  code: string;
}): Response {
  if (opts.cleanPath.startsWith("/api/")) return jsonErrorResponse(opts);
  error(opts.status, opts.message);
}

export const handle: Handle = async ({ event, resolve }) => {
  const startMs = performance.now();
  const probe = healthProbeKind(event.url.pathname);
  const publicSystemPath = isPublicSystemPath(event.url.pathname);
  let recordedStatus: number | null = null;
  try {
    const response = await runHandle({ event, resolve });
    setSecurityHeaders(response);
    recordedStatus = response.status;
    return response;
  } catch (err) {
    recordedStatus = thrownStatus(err);
    throw err;
  } finally {
    const routeId = event.route.id ?? "unmatched";
    if (probe) {
      healthProbeDuration.record((performance.now() - startMs) / 1000, {
        probe,
        result:
          recordedStatus !== null && recordedStatus >= 200 && recordedStatus < 300
            ? "success"
            : "failure",
      } satisfies HealthProbeLabels);
    } else if (!publicSystemPath && !routeId.endsWith("/stream")) {
      apiRequestDuration.record((performance.now() - startMs) / 1000, {
        route: routeId,
        method: event.request.method,
        status_class: statusClass(recordedStatus ?? 500),
      } satisfies ApiRequestLabels);
    }
  }
};

type HandleEvent = Parameters<Handle>[0]["event"];
type HandleResolve = Parameters<Handle>[0]["resolve"];

function jsonErrorResponse(opts: {
  code?: string;
  message: string;
  requestId: string;
  status: number;
  extra?: Record<string, unknown>;
}): Response {
  return problemResponse(
    opts.status,
    opts.message,
    { ...opts.extra, ...(opts.code ? { code: opts.code } : {}) },
    { "x-request-id": opts.requestId },
  );
}

function readBearerToken(event: HandleEvent): string | null {
  const authorization = event.request.headers.get("authorization");
  if (!authorization) return null;
  const match = /^Bearer\s+(\S.*)$/i.exec(authorization);
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

async function authenticateApiToken(
  event: HandleEvent,
  cleanPath: string,
): Promise<Response | null> {
  const token = readBearerToken(event);
  if (!token) return null;
  const requestId = event.locals.requestId;

  const operation = findApiOperation(event.request.method, cleanPath);
  if (!operation?.meta.credentials) {
    return jsonErrorResponse({
      code: "credential_not_accepted",
      message: "CLI credentials are not accepted by this endpoint.",
      requestId,
      status: 403,
    });
  }

  const clientHeader = event.request.headers.get(CLIENT_HEADER);
  const client = parseClientHeader(clientHeader);
  if (!client) {
    return jsonErrorResponse({
      code: "client_required",
      message: `Credential requests must send ${CLIENT_HEADER}: <client name>/<version>.`,
      requestId,
      status: 400,
    });
  }
  if (client.name === "cli" && !isClientVersionSupported(client.version)) {
    return jsonErrorResponse({
      code: "upgrade_required",
      message: `This nojv is too old. Upgrade to ${MIN_CLIENT_VERSION} or newer.`,
      requestId,
      status: 426,
      extra: { minimumVersion: MIN_CLIENT_VERSION },
    });
  }

  try {
    const ip = getClientIp(event);
    const denied = blockedAuthRateLimitResponse(
      await apiTokenAuthRateLimiter.consume(ip),
      requestId,
      apiTokenAuthRateLimiter.duration,
      "Too many API authentication requests. Try again later.",
    );
    if (denied) return denied;
    const verified = await apiTokenDomain.verifyApiToken({ ip, token });
    event.locals.apiToken = { ...verified, client: `${client.name}/${client.version}` };
    event.locals.apiTokenActor = verified.actor;
  } catch (err) {
    const classified = classifyRequestError(err, event);
    return jsonErrorResponse({
      ...(err instanceof HttpError && err.code ? { code: err.code } : {}),
      message: classified.message,
      requestId,
      status: classified.status,
    });
  }

  return null;
}

async function handleApiAuthRoute(
  event: HandleEvent,
  cleanPath: string,
  resolve: HandleResolve,
): Promise<Response | null> {
  if (cleanPath !== "/api/auth" && !cleanPath.startsWith("/api/auth/")) {
    return null;
  }

  const ip = getClientIp(event);
  const authRateLimit = await authRateLimiter.consume(ip);
  const authRateLimitResponse = blockedAuthRateLimitResponse(
    authRateLimit,
    event.locals.requestId,
    authRateLimiter.duration,
  );
  if (authRateLimitResponse) return authRateLimitResponse;

  if (event.request.body) {
    const body = await readBodyWithinLimit(event.request, 64 * 1024);
    event = { ...event, request: new Request(event.request, { body }) };
  }

  await loadSession(event);
  if (event.locals.sessionUser?.disabled && cleanPath !== "/api/auth/sign-out") {
    const { headers } = await getAuth().api.signOut({
      headers: event.request.headers,
      returnHeaders: true,
    });
    const denied = jsonErrorResponse({
      code: "account_disabled",
      message: "This account has been disabled.",
      requestId: event.locals.requestId,
      status: 403,
    });
    for (const cookie of headers.getSetCookie()) denied.headers.append("set-cookie", cookie);
    return denied;
  }

  const isExamPasswordSignIn =
    event.request.method === "POST" && cleanPath === "/api/auth/sign-in/exam-password";
  const isPasswordSignIn =
    event.request.method === "POST" &&
    (cleanPath === "/api/auth/sign-in/email" || cleanPath === "/api/auth/sign-in/username");
  if (isPasswordSignIn || isExamPasswordSignIn) {
    let rateLimit: RateLimitResult;
    if (isExamPasswordSignIn) {
      const body: unknown = await event.request
        .clone()
        .json()
        .catch(() => null);
      const username =
        typeof body === "object" && body !== null && "username" in body
          ? body.username
          : undefined;
      rateLimit = await examSignInRateLimiter.consume(examSignInRateLimitKey(ip, username));
    } else {
      rateLimit = await signInRateLimiter.consume(ip);
    }
    const signInRateLimitResponse = blockedAuthRateLimitResponse(
      rateLimit,
      event.locals.requestId,
      isExamPasswordSignIn ? examSignInRateLimiter.duration : signInRateLimiter.duration,
      "Too many sign-in attempts. Try again later.",
    );
    if (signInRateLimitResponse) return signInRateLimitResponse;
  }
  const response = await resolve(event);
  response.headers.set("x-request-id", event.locals.requestId);
  return response;
}

function blockedAuthRateLimitResponse(
  result: RateLimitResult,
  requestId: string,
  retryAfterSec: number,
  limitedMessage = "Too many authentication requests. Try again later.",
): Response | null {
  if (result === "allowed") return null;
  const unavailable = result === "unavailable";
  return jsonErrorResponse({
    message: unavailable ? "Authentication rate limiter unavailable." : limitedMessage,
    requestId,
    status: unavailable ? 503 : 429,
    ...(unavailable ? {} : { extra: { retryAfterSec } }),
  });
}

async function loadSession(event: HandleEvent): Promise<void> {
  const session = await getAuth().api.getSession({
    headers: event.request.headers,
  });

  event.locals.session = session?.session ?? null;
  event.locals.user = session?.user ?? null;
  event.locals.sessionUser = (session?.user ?? null) as SessionUser | null;
}

async function enforceAccountState(event: HandleEvent, cleanPath: string): Promise<void> {
  if (event.locals.sessionUser?.disabled) {
    const sessionId = event.locals.session?.id;
    if (sessionId) {
      await revokeAdminAccess(sessionId);
    }
    event.locals.session = null;
    event.locals.user = null;
    event.locals.sessionUser = null;
    if (!cleanPath.startsWith("/signin") && !cleanPath.startsWith("/signup")) {
      redirect(302, "/signin?error=account-disabled");
    }
  }

  if (
    event.locals.sessionUser &&
    !event.locals.sessionUser.username &&
    !isProfileExempt(cleanPath)
  ) {
    redirect(302, "/complete-profile");
  }
}

function enforcePasswordChange(event: HandleEvent, cleanPath: string): void {
  if (
    event.locals.sessionUser?.mustChangePassword &&
    !cleanPath.startsWith("/api/") &&
    !cleanPath.startsWith("/account/change-password") &&
    !cleanPath.startsWith("/admin-signin") &&
    !cleanPath.startsWith("/complete-profile") &&
    !cleanPath.startsWith("/signin")
  ) {
    redirect(
      302,
      event.locals.sessionUser.isSuperAdmin ? "/admin-signin" : "/account/change-password",
    );
  }
}

function enforceSuperAdminVerification(event: HandleEvent, cleanPath: string): Response | null {
  const user = event.locals.sessionUser;
  if (!user?.isSuperAdmin || event.locals.adminAccessActive) return null;
  if (cleanPath.startsWith("/admin-signin")) return null;
  if (cleanPath.startsWith("/api/")) {
    return jsonErrorResponse({
      code: "super_admin_mfa_required",
      message: "Complete super admin security verification first.",
      requestId: event.locals.requestId,
      status: 403,
    });
  }
  const returnTo =
    cleanPath.startsWith("/") && !cleanPath.startsWith("//") ? cleanPath : "/admin";
  redirect(302, `/admin-signin?returnTo=${encodeURIComponent(returnTo)}`);
}

async function resolveRequestAdminAccess(event: HandleEvent): Promise<void> {
  const user = event.locals.sessionUser;
  const sessionId = event.locals.session?.id;

  event.locals.adminAccessActive =
    user?.platformRole === "admin" &&
    !!sessionId &&
    (await resolveAdminAccess(sessionId, adminAccessPrincipal(user)));
}

async function enforceSuperAdminSessionAge(event: HandleEvent): Promise<Response | null> {
  const user = event.locals.sessionUser;
  const session = event.locals.session;
  if (!user?.isSuperAdmin || !session) {
    return null;
  }
  if (!isSuperAdminSessionExpired(new Date(session.createdAt))) {
    return null;
  }
  const { headers } = await getAuth().api.signOut({
    headers: event.request.headers,
    returnHeaders: true,
  });
  event.locals.session = null;
  event.locals.user = null;
  event.locals.sessionUser = null;
  headers.set("location", "/admin-signin?error=session-expired");
  return new Response(null, { status: 302, headers });
}

async function recordExamVisibilityLost(
  sessionUser: NonNullable<HandleEvent["locals"]["sessionUser"]>,
  examCtx: ActiveExamContext,
  cleanPath: string,
): Promise<void> {
  try {
    await examDomain.session.recordEvent(
      {
        displayName: sessionUser.name,
        email: sessionUser.email,
        username: sessionUser.username ?? "",
        platformRole: sessionUser.platformRole,
        userId: sessionUser.id,
      },
      {
        examId: examCtx.exam.id,
        eventType: "visibility_lost",
        metadata: { attemptedPath: cleanPath },
      },
    );
  } catch (err) {
    examLockLogger.warn("recordEvent(visibility_lost) failed", {
      userId: sessionUser.id,
      examId: examCtx.exam.id,
      err: err instanceof Error ? err.message : String(err),
    });
  }
}

async function enforceExamGate(
  event: HandleEvent,
  cleanPath: string,
): Promise<Response | null> {
  const sessionUser = event.locals.sessionUser;
  if (!sessionUser || cleanPath === "/exam-access-denied") {
    return null;
  }

  let examCtx: ActiveExamContext | null;
  try {
    examCtx = await getActiveExamContext(sessionUser.id);
  } catch (err) {
    examLockLogger.error("getActiveExamContext failed — failing closed", {
      userId: sessionUser.id,
      err: err instanceof Error ? err.message : String(err),
    });
    return denyExamGate({
      cleanPath,
      requestId: event.locals.requestId,
      status: 503,
      message: m.examShell_ipGateUnavailable(),
      code: "exam_context_unavailable",
    });
  }

  if (!examCtx) {
    return null;
  }

  const examPrefix = `/exams/${examCtx.exam.id}`;
  const isExamPath = cleanPath === examPrefix || cleanPath.startsWith(`${examPrefix}/`);
  const pageLockEnabled = examCtx.exam.pageLockEnabled;
  if (!pageLockEnabled && !isExamPath) return null;

  const ip = getClientIp(event);
  let verdict;
  try {
    verdict = await proctoringDomain.checkProctoringGate({
      entityKind: "exam",
      entityId: examCtx.exam.id,
      recordIpViolation: isExamEntryAttempt(event, examCtx.exam.id),
      userId: sessionUser.id,
      ip,
    });
  } catch (err) {
    examLockLogger.error("exam proctoring gate failed — failing closed", {
      userId: sessionUser.id,
      examId: examCtx.exam.id,
      err: err instanceof Error ? err.message : String(err),
    });
    return denyExamGate({
      cleanPath,
      requestId: event.locals.requestId,
      status: 503,
      message: m.examShell_ipGateUnavailable(),
      code: "exam_ip_gate_unavailable",
    });
  }

  event.locals.examGate = { entityId: examCtx.exam.id, verdict };

  const denial = resolveExamGateDenial(verdict, cleanPath);
  if (denial) {
    if (event.isDataRequest && denial.code === "exam_ip_blocked") {
      redirect(303, "/exam-access-denied");
    }
    return denyExamGate({
      cleanPath,
      requestId: event.locals.requestId,
      status: denial.status,
      message: denial.scope === "all" ? m.examShell_ipBlocked() : m.examShell_examUnavailable(),
      code: denial.code,
    });
  }

  if (pageLockEnabled && isExamForbiddenApiRequest(cleanPath, event.request.method)) {
    return denyExamGate({
      cleanPath,
      requestId: event.locals.requestId,
      status: 403,
      message: m.examShell_examUnavailable(),
      code: "exam_api_scope",
    });
  }

  if (pageLockEnabled && !isAllowedPathForExam(cleanPath, examCtx)) {
    await recordExamVisibilityLost(sessionUser, examCtx, cleanPath);
    redirect(307, `/exams/${examCtx.exam.id}`);
  }

  return null;
}

const runHandle = async ({ event, resolve }: Parameters<Handle>[0]): Promise<Response> => {
  event.locals.requestId = deriveRequestId(event.request.headers);
  event.locals.apiToken = null;
  event.locals.apiTokenActor = null;
  event.locals.adminAccessActive = false;
  event.locals.examGate = null;

  if (event.url.pathname.startsWith("//")) {
    return new Response("Invalid request path", {
      status: 400,
      headers: { "x-request-id": event.locals.requestId },
    });
  }

  if (isPublicSystemPath(event.url.pathname)) {
    const response = await resolve(event);
    response.headers.set("x-request-id", event.locals.requestId);
    return response;
  }

  const cleanPath = stripLocalePrefix(event.url.pathname);

  const apiTokenAuthResponse = await authenticateApiToken(event, cleanPath);
  if (apiTokenAuthResponse) {
    return apiTokenAuthResponse;
  }

  const csrfResponse = enforceCsrf(event, cleanPath);
  if (csrfResponse) {
    return csrfResponse;
  }

  const authResponse = await handleApiAuthRoute(event, cleanPath, resolve);
  if (authResponse) {
    return authResponse;
  }

  await loadSession(event);
  if (
    event.locals.session?.examPassword &&
    isExamPasswordSecurityRequest(cleanPath, event.request.method)
  ) {
    return jsonErrorResponse({
      code: "exam_session_restricted",
      message: "Use your usual sign-in method to manage account security.",
      requestId: event.locals.requestId,
      status: 403,
    });
  }
  await consumeStepUpHandoff(event);
  await enforceAccountState(event, cleanPath);
  const expiredSessionResponse = await enforceSuperAdminSessionAge(event);
  if (expiredSessionResponse) {
    return expiredSessionResponse;
  }
  enforcePasswordChange(event, cleanPath);
  await resolveRequestAdminAccess(event);
  const superAdminVerificationResponse = enforceSuperAdminVerification(event, cleanPath);
  if (superAdminVerificationResponse) return superAdminVerificationResponse;
  const examResponse = await enforceExamGate(event, cleanPath);
  if (examResponse) {
    return examResponse;
  }

  return paraglideMiddleware(event.request, async ({ request, locale }) => {
    const response = await resolve(
      { ...event, request },
      {
        transformPageChunk: ({ html }) => html.replace("%paraglide.lang%", locale),
      },
    );
    if (event.locals.apiToken && response.status < 400) {
      await apiTokenDomain.recordApiTokenUse({
        client: event.locals.apiToken.client,
        ip: event.locals.apiToken.ip,
        tokenId: event.locals.apiToken.tokenId,
      });
    }
    response.headers.set("x-request-id", event.locals.requestId);
    return response;
  });
};

export const handleError: HandleServerError = ({ error, event, kind }) => {
  if (kind !== "unknown") return error;
  const status = 500;
  const classified = classifyError(error);
  const requestId = event.locals.requestId;

  if (classified.type === "http") {
    if (classified.status >= 500) {
      return { message: classifyRequestError(error, event).message };
    }
    errorLogger.warn("Unwrapped domain HttpError reached handleError", {
      method: event.request.method,
      requestId,
      status: classified.status,
      url: event.url.pathname,
    });
    return { message: classified.message };
  }

  errorLogger.error("Request failed", {
    err: error,
    method: event.request.method,
    requestId,
    status,
    url: event.url.pathname,
  });
  return { message: "Internal server error." };
};
