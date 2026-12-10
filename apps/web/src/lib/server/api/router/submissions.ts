import { submissionDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";

import { api } from "../procedure";
import {
  assertCliAllowedForSubmission,
  examCliForbidden,
  isCredentialRequest,
} from "../participant-block";

const s = api.submissions;
const HISTORY_PAGE_SIZE = 50;

export const submissions = {
  create: s.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await assertCliAllowedForSubmission(context.event, actor, input.context);
    const submission = await submissionDomain.submitAndDispatch(
      input,
      actor,
      getClientIp(context.event),
    );
    const pollUrl = `/api/submissions/${submission.id}`;
    return {
      headers: { location: pollUrl },
      body: {
        pollUrl,
        submissionId: submission.id,
        status: submission.status,
        submittedAt: submission.createdAt.toISOString(),
        cooldownSec: submission.cooldownSec,
      },
    };
  }),
  list: s.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    if (input.context) await assertCliAllowedForSubmission(context.event, actor, input.context);
    const result = await submissionDomain.listWorkspaceSubmissions({
      actor,
      ...(input.problemId ? { problemId: input.problemId } : {}),
      ...(input.context ? { context: input.context } : {}),
      ...(input.cursor ? { cursor: input.cursor } : {}),
      limit: input.limit ?? 50,
    });
    if (!isCredentialRequest(context.event)) return result;
    return { ...result, items: result.items.filter((item) => item.context !== "exam") };
  }),
  history: s.history.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const ownCredentialHistory =
      isCredentialRequest(context.event) && !(input.context && input.id);
    if (ownCredentialHistory && input.contextType === "exam") throw examCliForbidden();
    const options = {
      actor,
      limit: HISTORY_PAGE_SIZE,
      page: input.page,
      ...(input.snapshot ? { snapshot: input.snapshot } : {}),
      ...(input.sort || input.order
        ? { sort: { key: input.sort ?? "createdAt", direction: input.order ?? "desc" } }
        : {}),
      filters: {
        ...(input.filterProblemId ? { problemId: input.filterProblemId } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.language ? { language: input.language } : {}),
        ...(input.contextType ? { contextType: input.contextType } : {}),
        ...(input.search ? { search: input.search } : {}),
        ...(input.userSearch ? { userSearch: input.userSearch } : {}),
        ...(input.ipSearch ? { ipSearch: input.ipSearch } : {}),
        ...(ownCredentialHistory ? { excludeExams: true } : {}),
      },
    };
    if (input.context && input.id) {
      return submissionDomain.listContextSubmissionsPaged({
        ...options,
        context: { type: input.context, id: input.id },
      });
    }
    return submissionDomain.listUserSubmissions(options);
  }),
  pending: s.pending.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return submissionDomain.listPendingSubmissionOperations(actor, input.cursor);
  }),
  status: s.status.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return submissionDomain.listSubmissionOperations(actor, input.ids.split(","));
  }),
  get: s.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return submissionDomain.getSubmissionOperation(actor, input.id, true);
  }),
  source: s.source.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const submission = await submissionDomain.getSubmissionForActor(actor, input.id);
    const files = await submissionDomain.getSubmissionSources(submission.id);
    return { files, language: submission.language };
  }),
};
