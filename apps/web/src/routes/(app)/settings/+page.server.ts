import {
  areSecuritySettingsUnlocked,
  ConflictError,
  ForbiddenError,
  getSecurityFactorState,
  notificationDomain,
  securityGenerationProof,
  userDomain,
} from "@nojv/application";
import { notificationPreferencesSchema } from "@nojv/core";
import { isAPIError } from "better-auth/api";
import { z } from "zod";
import { fail, redirect } from "@sveltejs/kit";
import type { RequestEvent } from "@sveltejs/kit";
import { message, superValidate } from "sveltekit-superforms/server";
import { zod4 } from "sveltekit-superforms/adapters";

import { getAuth } from "#lib/auth.server.js";
import { isReservedUsername } from "#lib/utils/school.js";
import { requireAuth } from "#lib/server/auth.js";
import { isLinkProvider, wouldOrphanAccount } from "#lib/server/account-connections.js";
import { handleSendVerificationAction } from "#lib/server/shared/school-verification.js";
import { withRateLimit, withRateLimitActions } from "#lib/server/shared/action-handlers.js";
import { forwardSetCookies } from "#lib/server/shared/auth-cookies.js";
import type { FormMessage } from "#lib/types/form-message.js";

import type { Actions, PageServerLoad } from "./$types";
import { loadTwoFactor, twoFactorActions } from "./two-factor-actions";

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function isSecurityLockedError(err: unknown): boolean {
  return isAPIError(err) && err.body?.code === "SECURITY_SETTINGS_LOCKED";
}

async function listAccounts(event: RequestEvent) {
  return getAuth().api.listUserAccounts({ headers: event.request.headers });
}

export const load: PageServerLoad = async (event) => {
  const { locals } = event;
  if (!locals.user) {
    redirect(302, "/");
  }

  const sessionUser = locals.sessionUser;
  const username = sessionUser?.username ?? null;
  const platformRole = sessionUser?.platformRole ?? "student";
  const isSchoolVerified = username !== null && isReservedUsername(username);

  const prefs = await notificationDomain.getNotificationPreferences(locals.user.id);
  const notificationForm = await superValidate(prefs, zod4(notificationPreferencesSchema));

  const twoFactor = await loadTwoFactor(event);
  const accounts = sessionUser?.isSuperAdmin ? [] : await listAccounts(event);
  const accountEmails = sessionUser?.isSuperAdmin
    ? {}
    : await userDomain.listLinkedAccountEmails(locals.user.id);

  return {
    platformRole,
    notificationForm,
    email: locals.user.email,
    username,
    isSchoolVerified,
    canLinkProviders: !sessionUser?.isSuperAdmin,
    accounts: accounts.flatMap((account) =>
      isLinkProvider(account.providerId)
        ? [
            {
              provider: account.providerId,
              accountId: account.accountId,
              email: accountEmails[`${account.providerId}:${account.accountId}`] ?? null,
              createdAt: account.createdAt.toISOString(),
            },
          ]
        : [],
    ),
    ...twoFactor,
  };
};

export const actions = {
  ...withRateLimitActions(twoFactorActions),

  sendVerification: handleSendVerificationAction,

  updateNotificationPreferences: withRateLimit(async (event) => {
    const actor = requireAuth(event);
    const form = await superValidate(event, zod4(notificationPreferencesSchema));
    if (!form.valid) {
      return fail(400, { form });
    }

    await notificationDomain.updateNotificationPreferences(actor.userId, form.data);

    return message<FormMessage>(form, { kind: "success", text: "OK" });
  }),

  link: withRateLimit(async (event) => {
    requireAuth(event);
    if (event.locals.sessionUser?.isSuperAdmin) {
      return fail(403, { error: "linkFailed" });
    }
    const provider = formString(await event.request.formData(), "provider");
    if (!isLinkProvider(provider)) {
      return fail(400, { error: "unknownProvider" });
    }
    let res;
    try {
      res = await getAuth().api.linkSocialAccount({
        body: { provider, callbackURL: "/settings", errorCallbackURL: "/settings" },
        headers: event.request.headers,
        returnHeaders: true,
      });
    } catch (err) {
      if (isSecurityLockedError(err)) return fail(403, { error: "securityLocked" });
      throw err;
    }
    if (res.response.url) {
      forwardSetCookies(event, res.headers);
      redirect(303, res.response.url, {
        external: [
          provider === "github" ? "https://github.com" : "https://accounts.google.com",
        ],
      });
    }
    return fail(400, { error: "linkFailed" });
  }),

  unlink: withRateLimit(async (event) => {
    requireAuth(event);
    if (event.locals.sessionUser?.isSuperAdmin) {
      return fail(403, { error: "unlinkFailed" });
    }
    const formData = await event.request.formData();
    const provider = formString(formData, "provider");
    const accountId = formString(formData, "accountId");
    if (!isLinkProvider(provider) || !accountId) {
      return fail(400, { error: "unknownProvider" });
    }
    const accounts = await listAccounts(event);
    const account = accounts.find(
      (candidate) => candidate.providerId === provider && candidate.accountId === accountId,
    );
    if (!account) return fail(400, { error: "unlinkFailed" });
    const providerIds = accounts.map((candidate) => candidate.providerId);
    if (wouldOrphanAccount(providerIds, provider)) {
      return fail(400, { error: "orphan" });
    }
    try {
      await getAuth().api.unlinkAccount({
        body: { accountId: account.id },
        headers: event.request.headers,
      });
    } catch (err) {
      if (isSecurityLockedError(err)) return fail(403, { error: "securityLocked" });
      return fail(400, { error: "unlinkFailed" });
    }
    return { unlinked: provider };
  }),

  changeSecurityEmail: withRateLimit(async (event) => {
    requireAuth(event);
    if (event.locals.sessionUser?.isSuperAdmin) {
      return fail(403, { error: "securityEmailForbidden" });
    }
    const raw = formString(await event.request.formData(), "newEmail")
      .trim()
      .toLowerCase();
    if (!z.email().safeParse(raw).success) {
      return fail(400, { error: "securityEmailInvalid" });
    }
    if (raw === event.locals.user?.email.toLowerCase()) {
      return fail(400, { error: "securityEmailUnchanged" });
    }

    try {
      await getAuth().api.changeEmail({
        body: { newEmail: raw, callbackURL: "/settings" },
        headers: event.request.headers,
      });
    } catch (err) {
      if (isAPIError(err)) {
        if (err.status === "CONFLICT") return fail(409, { error: "securityEmailTaken" });
        if (err.status === "FORBIDDEN") return fail(403, { error: "securityEmailLocked" });
      }
      return fail(400, { error: "securityEmailFailed" });
    }
    return { securityEmailSentTo: event.locals.user?.email ?? "" };
  }),

  deleteAccount: withRateLimit(async (event) => {
    const actor = requireAuth(event);
    if (event.locals.sessionUser?.isSuperAdmin) {
      return fail(403, { error: "deleteForbidden" });
    }
    const confirmation = formString(await event.request.formData(), "confirmation").trim();
    const expected = (
      event.locals.sessionUser?.username ?? event.locals.user?.email
    )?.toLowerCase();
    if (!expected || confirmation.toLowerCase() !== expected) {
      return fail(400, { error: "deleteConfirmation" });
    }
    if ((await getSecurityFactorState(actor.userId))?.hasSecurityFactor) {
      const sessionId = event.locals.session?.id;
      const sessionUser = event.locals.sessionUser;
      if (
        !sessionId ||
        !sessionUser ||
        !(await areSecuritySettingsUnlocked(sessionId, securityGenerationProof(sessionUser)))
      ) {
        return fail(403, { error: "securityLocked" });
      }
    }

    try {
      if (!(await userDomain.deleteUser(false, actor.userId))) {
        return fail(404, { error: "deleteFailed" });
      }
    } catch (err) {
      if (err instanceof ConflictError) return fail(409, { error: "deleteBlocked" });
      if (err instanceof ForbiddenError) return fail(403, { error: "deleteForbidden" });
      throw err;
    }

    const cookie = (await getAuth().$context).createAuthCookie("session_token");
    event.cookies.delete(cookie.name, { path: cookie.attributes.path ?? "/" });
    redirect(303, "/");
  }),
} satisfies Actions;
