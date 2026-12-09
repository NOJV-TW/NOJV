import { scoreOverrideDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";

import { api } from "../procedure";
import { gradingContext, gradingRow, gradingStudent } from "../grading-rows";

const o = api.overrides;

function overrideRow(row: {
  id: string;
  courseMembershipId: string;
  problemId: string;
  assessmentId: string | null;
  examId: string | null;
  overrideScore: number;
  reason: string;
  createdByUserId: string | null;
  updatedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...gradingRow(row),
    overrideScore: row.overrideScore,
    reason: row.reason,
    createdByUserId: row.createdByUserId,
    updatedByUserId: row.updatedByUserId,
  };
}

export const overrides = {
  list: o.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const scope = gradingContext(input);
    await scoreOverrideDomain.assertCanViewScoreOverrides(actor, scope);
    const rows = await scoreOverrideDomain.listByContext(scope);
    return {
      items: rows.map((row) => ({ ...overrideRow(row), ...gradingStudent(row) })),
      nextCursor: null,
    };
  }),
  create: o.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const row = await scoreOverrideDomain.createOverride(actor, input);
    return { headers: { location: `/api/overrides/${row.id}` }, body: overrideRow(row) };
  }),
  update: o.update.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const row = await scoreOverrideDomain.updateOverride(actor, input.id, {
      ...(input.overrideScore !== undefined ? { overrideScore: input.overrideScore } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    });
    return overrideRow(row);
  }),
  delete: o.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await scoreOverrideDomain.deleteOverride(actor, input.id);
  }),
};
