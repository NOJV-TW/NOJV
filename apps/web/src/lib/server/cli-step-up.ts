import {
  ForbiddenError,
  getSecurityFactorState,
  hasFreshStepUp,
  securityGenerationProof,
} from "@nojv/application";
import type { RequestEvent } from "@sveltejs/kit";

import { requireAuth } from "#lib/server/auth.js";

export async function hasCliStepUp(event: RequestEvent): Promise<boolean> {
  const sessionId = event.locals.session?.id;
  const sessionUser = event.locals.sessionUser;
  if (!sessionId || !sessionUser) return false;
  return hasFreshStepUp(sessionId, securityGenerationProof(sessionUser));
}

export async function requireCliStepUp(event: RequestEvent): Promise<void> {
  const actor = requireAuth(event);
  if (!(await getSecurityFactorState(actor.userId))?.hasSecurityFactor) {
    throw new ForbiddenError("Set up an authenticator or passkey first.");
  }
  if (!(await hasCliStepUp(event))) throw new ForbiddenError("Step-up verification required.");
}
