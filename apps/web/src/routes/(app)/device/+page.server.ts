import { apiTokenDomain, getSecurityFactorState } from "@nojv/application";
import { fail, redirect } from "@sveltejs/kit";
import type { Actions, RequestEvent } from "@sveltejs/kit";

import { getActorContext, requireAuth } from "#lib/server/auth.js";
import { hasCliStepUp, requireCliStepUp } from "#lib/server/cli-step-up.js";
import { withRateLimit } from "#lib/server/shared/action-handlers.js";

function errorKey(err: unknown): "invalid" | "forbidden" | "unexpected" {
  const status = err instanceof Error && "status" in err ? Number(err.status) : 500;
  if (status === 400 || status === 404) return "invalid";
  if (status === 403) return "forbidden";
  return "unexpected";
}

export const load = async (event: RequestEvent) => {
  if (!getActorContext(event)) {
    redirect(
      302,
      `/signin?returnTo=${encodeURIComponent(event.url.pathname + event.url.search)}`,
    );
  }
  const actor = requireAuth(event);
  const rawCode = event.url.searchParams.get("code");
  const factors = await getSecurityFactorState(actor.userId);
  const hasFactor = factors?.hasSecurityFactor ?? false;
  const stepUp = {
    required: hasFactor && !(await hasCliStepUp(event)),
    hasTotp: factors?.hasTotp ?? false,
    hasPasskey: factors?.hasPasskey ?? false,
  };
  if (!rawCode) return { request: null, invalid: false, stepUp };
  try {
    const request = await apiTokenDomain.describeDeviceAuthorization(rawCode);
    return { request, invalid: false, stepUp };
  } catch {
    return { request: null, invalid: true, stepUp };
  }
};

export const actions = {
  default: withRateLimit(async (event) => {
    const actor = requireAuth(event);
    const formData = await event.request.formData();
    const rawCode = formData.get("userCode");
    const userCode = typeof rawCode === "string" ? rawCode : "";
    const approve = formData.get("decision") === "approve";
    try {
      await requireCliStepUp(event, { factorRequired: false });
      await apiTokenDomain.decideDeviceAuthorization({
        userCode,
        userId: actor.userId,
        approve,
      });
      return { decided: approve ? ("approved" as const) : ("denied" as const) };
    } catch (err) {
      const key = errorKey(err);
      return fail(key === "invalid" ? 400 : key === "forbidden" ? 403 : 500, { errorKey: key });
    }
  }),
} satisfies Actions;
