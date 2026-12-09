import { clarificationDomain, contestDomain, ForbiddenError } from "@nojv/application";
import type { SubmissionContext } from "@nojv/core";
import type { RequestEvent } from "@sveltejs/kit";

import type { ActorContext, CompletedActorContext } from "#lib/server/auth.js";

export function isCredentialRequest(event: Pick<RequestEvent, "locals">): boolean {
  return event.locals.apiToken !== null;
}

export function examCliForbidden(): ForbiddenError {
  return new ForbiddenError("Exams cannot be taken from the CLI. Use the browser.", {
    code: "exam_cli_forbidden",
  });
}

export async function assertCliContestAccess(
  event: Pick<RequestEvent, "locals">,
  actor: ActorContext,
  contestId: string,
): Promise<void> {
  if (!isCredentialRequest(event)) return;
  const contest = await contestDomain.getContestById(contestId);
  if (!contest) return;
  if (contestDomain.canManageContest(actor.userId, contest, actor.platformRole)) return;
  const now = Date.now();
  if (contest.startsAt.getTime() <= now && now < contest.endsAt.getTime()) {
    throw new ForbiddenError(
      "A running contest cannot be joined from the CLI. Use the browser until it ends.",
      { code: "contest_cli_forbidden" },
    );
  }
}

export async function assertCliAllowedForSubmission(
  event: Pick<RequestEvent, "locals">,
  actor: ActorContext,
  context: SubmissionContext,
): Promise<void> {
  if (!isCredentialRequest(event)) return;
  if (context.type === "exam") throw examCliForbidden();
  if (context.type === "virtual") {
    throw new ForbiddenError("Virtual contests cannot be run from the CLI. Use the browser.", {
      code: "contest_cli_forbidden",
    });
  }
  if (context.type === "contest") await assertCliContestAccess(event, actor, context.contestId);
}

export async function assertCliClarificationAccess(
  event: Pick<RequestEvent, "locals">,
  actor: CompletedActorContext,
  context: clarificationDomain.ClarificationContext,
  action: "read" | "ask",
): Promise<void> {
  if (!isCredentialRequest(event)) return;
  if (context.type === "exam") {
    if (action === "ask" || !(await clarificationDomain.canSeeAuthor(actor, context))) {
      throw examCliForbidden();
    }
    return;
  }
  if (context.type === "contest") await assertCliContestAccess(event, actor, context.contestId);
}
