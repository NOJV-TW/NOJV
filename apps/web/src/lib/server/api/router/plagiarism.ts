import { NotFoundError, plagiarismDomain } from "@nojv/application";
import type { RequestEvent } from "@sveltejs/kit";

import { requireApiAuth } from "#lib/server/auth.js";
import { assertCanManagePlagiarism } from "#lib/server/plagiarism-pair.js";
import {
  serializePlagiarismFlags,
  serializePlagiarismReport,
} from "#lib/server/shared/plagiarism-view.js";

import { api } from "../procedure";

const p = api.plagiarism;

async function managedTarget(
  event: RequestEvent,
  input: { contextId: string; contextType: plagiarismDomain.PlagiarismContext },
  denial: string,
) {
  const resolved = await plagiarismDomain.getPlagiarismTarget(
    input.contextId,
    input.contextType,
  );
  await assertCanManagePlagiarism(event, resolved, denial);
  return resolved.target;
}

export const plagiarism = {
  listReports: p.listReports.handler(async ({ context, input }) => {
    requireApiAuth(context.event);
    const target = await managedTarget(
      context.event,
      input,
      "Only staff can view plagiarism reports.",
    );
    const [report, flags] = await Promise.all([
      plagiarismDomain.findPlagiarismReport(target),
      plagiarismDomain.listFlagsForContext(input.contextType, target.id),
    ]);
    const serialized = serializePlagiarismReport(report);
    return {
      items: serialized ? [{ ...serialized, flags: serializePlagiarismFlags(flags) }] : [],
      nextCursor: null,
    };
  }),
  run: p.run.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const target = await managedTarget(
      context.event,
      input,
      "Only staff can trigger plagiarism checks.",
    );
    await plagiarismDomain.createPlagiarismReport(target, actor.userId);
    await plagiarismDomain.dispatchPlagiarismCheck({
      targetId: target.id,
      targetType: target.type,
      triggeredById: actor.userId,
    });
    return {
      headers: {
        location: `/api/plagiarism/${encodeURIComponent(target.id)}/reports?contextType=${input.contextType}`,
      },
      body: {
        contextType: input.contextType,
        contextId: target.id,
        status: "pending" as const,
      },
    };
  }),
  source: p.source.handler(async ({ context, input }) => {
    requireApiAuth(context.event);
    const target = await managedTarget(
      context.event,
      input,
      "Only staff can view plagiarism source code.",
    );
    const source = await plagiarismDomain.getPlagiarismSourceCode(
      target,
      input.userId,
      input.problemId,
    );
    if (!source) {
      throw new NotFoundError("No accepted submission for this student and problem.", {
        code: "source_not_found",
      });
    }
    return source;
  }),
  flag: p.flag.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const flag = await plagiarismDomain.flagPair(actor, {
      contextType: input.contextType,
      contextId: input.contextId,
      pairKey: plagiarismDomain.buildPairKey(input.userAId, input.userBId, input.problemId),
      note: input.note ?? null,
    });
    return {
      headers: { location: `/api/plagiarism-flags/${flag.id}` },
      body: { ...flag, flaggedAt: flag.flaggedAt.toISOString() },
    };
  }),
  unflag: p.unflag.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await plagiarismDomain.unflagPair(actor, input.id);
  }),
};
