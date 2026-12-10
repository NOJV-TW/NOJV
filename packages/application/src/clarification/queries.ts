import { clarificationRepo, type ClarificationRow } from "@nojv/db";

import type { ActorContext } from "../shared/actor-context";
import { NotFoundError } from "../shared/errors";
import {
  assertCanViewClarifications,
  assertCourseMemberOfContext,
  canSeeAuthor,
  canViewClarifications,
} from "./permissions";
import { fromContextDbFields, toContextDbFields, type ClarificationContext } from "./types";

export interface ProjectedClarification extends Omit<
  ClarificationRow,
  "askedBy" | "answeredBy" | "askedByUserId"
> {
  askedByUserId: string | null;
  askedBy: { id: string; username: string; name: string } | null;
  answeredBy: { id: string; username: string; name: string } | null;
  isMine: boolean;
}

function normalizeUser(
  u: { id: string; username: string | null; name: string } | null,
): { id: string; username: string; name: string } | null {
  if (!u) return null;
  return { id: u.id, username: u.username ?? "", name: u.name };
}

export function projectRow(
  row: ClarificationRow,
  isStaff: boolean,
  viewerUserId?: string | null,
): ProjectedClarification {
  return {
    ...row,
    askedByUserId: isStaff ? row.askedByUserId : null,
    askedBy: isStaff ? normalizeUser(row.askedBy) : null,
    answeredBy: normalizeUser(row.answeredBy),
    isMine: viewerUserId != null && row.askedByUserId === viewerUserId,
  };
}

export async function listForViewer(
  viewer: ActorContext,
  context: ClarificationContext,
  since?: Date,
): Promise<ProjectedClarification[]> {
  await assertCourseMemberOfContext(viewer, context);
  await assertCanViewClarifications(viewer, context);
  const db = toContextDbFields(context);
  const rows = await clarificationRepo.listForContext(db.contextType, db.contextId, since);
  const isStaff = await canSeeAuthor(viewer, context);
  const visible = isStaff
    ? rows
    : rows.filter((r) => r.askedByUserId === viewer.userId || r.isPublic);
  return visible.map((r) => projectRow(r, isStaff, viewer.userId));
}

export async function getForViewer(
  viewer: ActorContext,
  id: string,
): Promise<{ clarification: ProjectedClarification; context: ClarificationContext }> {
  const row = await clarificationRepo.findById(id);
  if (!row || row.deletedAt) throw new NotFoundError("Clarification not found.");
  const context = fromContextDbFields(row);
  await assertCourseMemberOfContext(viewer, context);
  const isStaff = await canSeeAuthor(viewer, context);
  const visible =
    isStaff ||
    ((row.askedByUserId === viewer.userId || row.isPublic) &&
      (await canViewClarifications(viewer, context)));
  if (!visible) throw new NotFoundError("Clarification not found.");
  return { clarification: projectRow(row, isStaff, viewer.userId), context };
}

export function buildClarificationLink(context: ClarificationContext, id: string): string {
  switch (context.type) {
    case "contest":
      return `/contests/${context.contestId}#clarification-${id}`;
    case "exam":
      return `/exams/${context.examId}#clarification-${id}`;
    case "assignment":
      return `/assignments/${context.assignmentId}#clarification-${id}`;
  }
}
