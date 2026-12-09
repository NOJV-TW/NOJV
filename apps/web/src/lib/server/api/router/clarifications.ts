import { clarificationDomain, ValidationError } from "@nojv/application";
import { clarificationTemplateText } from "@nojv/core";

import { requireApiAuth } from "#lib/server/auth.js";

import { api } from "../procedure";
import { assertCliClarificationAccess } from "../participant-block";

const c = api.clarifications;

function toDto(row: clarificationDomain.ProjectedClarification) {
  return {
    id: row.id,
    contextType: row.contextType,
    contextId: row.contextId,
    problemId: row.problemId,
    problem: row.problem,
    questionText: row.questionText,
    answerText: row.answerText,
    state: row.state,
    isPublic: row.isPublic,
    isMine: row.isMine,
    askedByUserId: row.askedByUserId,
    askedBy: row.askedBy,
    answeredByUserId: row.answeredByUserId,
    answeredBy: row.answeredBy,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function contextFromQuery(input: {
  assignmentId?: string | undefined;
  examId?: string | undefined;
  contestId?: string | undefined;
}): clarificationDomain.ClarificationContext {
  if (input.assignmentId) return { type: "assignment", assignmentId: input.assignmentId };
  if (input.examId) return { type: "exam", examId: input.examId };
  if (input.contestId) return { type: "contest", contestId: input.contestId };
  throw new ValidationError("Give exactly one of assignmentId, examId or contestId.");
}

export const clarifications = {
  list: c.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const scope = contextFromQuery(input);
    await assertCliClarificationAccess(context.event, actor, scope, "read");
    const rows = await clarificationDomain.listForViewer(
      actor,
      scope,
      input.since ? new Date(input.since) : undefined,
    );
    return { items: rows.map(toDto), nextCursor: null };
  }),
  get: c.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const found = await clarificationDomain.getForViewer(actor, input.id);
    await assertCliClarificationAccess(context.event, actor, found.context, "read");
    return toDto(found.clarification);
  }),
  create: c.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await assertCliClarificationAccess(context.event, actor, input.context, "ask");
    const row = await clarificationDomain.ask(actor, {
      context: input.context,
      problemId: input.problemId ?? null,
      questionText: input.questionText,
    });
    return { headers: { location: `/api/clarifications/${row.id}` }, body: toDto(row) };
  }),
  answer: c.answer.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const row = await clarificationDomain.answer(
      actor,
      input.id,
      input.template
        ? { answerText: clarificationTemplateText[input.template], isPublic: true }
        : { answerText: input.answerText ?? "", isPublic: input.isPublic },
    );
    return toDto(row);
  }),
  dismiss: c.dismiss.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return toDto(await clarificationDomain.dismiss(actor, input.id));
  }),
  delete: c.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const found = await clarificationDomain.getForViewer(actor, input.id);
    await assertCliClarificationAccess(context.event, actor, found.context, "read");
    await clarificationDomain.deleteClarification(actor, input.id);
  }),
};
