import { feedbackDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";

import { api } from "../procedure";
import { gradingContext, gradingRow, gradingStudent } from "../grading-rows";

const f = api.feedback;

function feedbackRow(
  row: Parameters<typeof gradingRow>[0] & {
    comment: string;
    authorUserId: string | null;
  },
) {
  return { ...gradingRow(row), comment: row.comment, authorUserId: row.authorUserId };
}

export const feedback = {
  list: f.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const scope = gradingContext(input);
    await feedbackDomain.assertCanViewFeedback(actor, scope);
    const rows = await feedbackDomain.listFeedbackForContext(scope);
    return {
      items: rows.map((row) => ({ ...feedbackRow(row), ...gradingStudent(row) })),
      nextCursor: null,
    };
  }),
  put: f.put.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { context: scope, ...fields } = input;
    return feedbackRow(
      await feedbackDomain.upsertFeedback(actor, { context: scope, input: fields }),
    );
  }),
  delete: f.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await feedbackDomain.deleteFeedback(actor, input.id);
  }),
};
