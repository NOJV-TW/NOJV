import { submissionDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";

import { api } from "../procedure";

const r = api.rejudges;

export const rejudges = {
  start: r.start.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { workflowId } = await submissionDomain.startRejudge(actor, input);
    return {
      headers: { location: `/api/rejudges/${workflowId}` },
      body: { workflowId, status: "queued" as const },
    };
  }),
  list: r.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { items } = await submissionDomain.listActiveRejudges(actor, {
      problemId: input.problemId,
      scope: {
        ...(input.contestId ? { contestId: input.contestId } : {}),
        ...(input.assignmentId ? { assessmentId: input.assignmentId } : {}),
        ...(input.examId ? { examId: input.examId } : {}),
      },
    });
    return { items, nextCursor: null };
  }),
  get: r.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return submissionDomain.queryRejudgeProgress(actor, input.workflowId);
  }),
  cancel: r.cancel.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { status } = await submissionDomain.cancelRejudge(actor, input.workflowId);
    const headers = { location: `/api/rejudges/${input.workflowId}` };
    return status === "requested"
      ? { status: 202 as const, headers, body: { status } }
      : { status: 200 as const, headers, body: { status } };
  }),
};
