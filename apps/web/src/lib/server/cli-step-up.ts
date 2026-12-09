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

export async function requireCliStepUp(
  event: RequestEvent,
  { factorRequired }: { factorRequired: boolean },
): Promise<void> {
  const actor = requireAuth(event);
  const hasFactor = (await getSecurityFactorState(actor.userId))?.hasSecurityFactor ?? false;
  if (!hasFactor) {
    if (factorRequired) throw new ForbiddenError("Set up an authenticator or passkey first.");
    if (!event.locals.session?.id)
      throw new ForbiddenError("Session authentication is required.");
    return;
  }
  if (!(await hasCliStepUp(event))) throw new ForbiddenError("Step-up verification required.");
}
