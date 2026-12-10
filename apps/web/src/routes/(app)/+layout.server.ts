import { createHmac } from "node:crypto";
import { submissionDomain } from "@nojv/application";
import { redirect } from "@sveltejs/kit";

import { EDITOR_LANGUAGE_COOKIE } from "#lib/components/features/problem/editors/editor-bindings.js";
import { getWebEnv } from "#lib/server/env.js";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = (event) => {
  const { pathname } = event.url;

  const session = event.locals.session;
  if (!session) {
    redirect(302, `/signin?returnTo=${encodeURIComponent(pathname + event.url.search)}`);
  }

  const secret = getWebEnv().BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is required for draft encryption.");

  return {
    user: event.locals.sessionUser,
    draftCipherKey: createHmac("sha256", secret)
      .update(`code-draft:${session.userId}`)
      .digest("base64"),
    adminAccessActive: event.locals.adminAccessActive,
    editorLanguage: event.cookies.get(EDITOR_LANGUAGE_COOKIE),
    submitCooldownFloorSec: submissionDomain.getSubmitCooldownFloorSec(),
  };
};
