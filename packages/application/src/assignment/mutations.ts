import { ensurePublicProblemImageInventories } from "../shared/uploaded-image";
import { assertLateSubmissionPolicy } from "../shared/late-submission-policy";
import { saveActivityGrading } from "../scoring/activity-grading";
import {
  assessmentAuditLogRepo,
  assessmentRepo,
  runTransaction,
  type Prisma,
  type TransactionClient,
} from "@nojv/db";
import { adjustmentRulesSchema, type AssessmentUpdate } from "@nojv/core";

import type { ActorContext } from "../shared/actor-context";
import { ConflictError, NotFoundError, ValidationError } from "../shared/errors";
import { getDomainOrchestration } from "../shared/orchestration";
import { lockCourseForStaffMutation } from "../course/problem-library";
import { stripUndefined } from "../shared/strip-undefined";
import { assertEffectiveTimeWindow } from "../shared/effective-time-window";
import { assignmentDueSoonInput } from "../shared/lifecycle-input";
import { enqueueLifecycleCancellation } from "../shared/lifecycle-cancellation";
import { publishAssignmentInTransaction } from "./publish";

async function requireAssignment(tx: TransactionClient, assignmentId: string) {
  const assignment = await assessmentRepo.withTx(tx).findById(assignmentId);
  if (!assignment) {
    throw new NotFoundError(`Assignment not found: ${assignmentId}`);
  }
  return assignment;
}

async function requireManagedAssignment(
  tx: TransactionClient,
  actor: ActorContext,
  assignmentId: string,
) {
  const scope = await tx.assessment.findUnique({
    where: { id: assignmentId },
    select: { courseId: true },
  });
  if (!scope) throw new NotFoundError(`Assignment not found: ${assignmentId}`);
  await lockCourseForStaffMutation(tx, actor, scope.courseId);
  await assessmentRepo.withTx(tx).lockForUpdate(assignmentId);
  return requireAssignment(tx, assignmentId);
}

type AssignmentLiveStatus = "draft" | "upcoming" | "started";

function deriveLiveStatus(
  row: { status: string; opensAt: Date },
  now: Date,
): AssignmentLiveStatus {
  if (row.status === "draft") return "draft";
  if (row.opensAt > now) return "upcoming";
  return "started";
}

function assertFieldsAllowedForStatus(
  liveStatus: AssignmentLiveStatus,
  current: { opensAt: Date; dueAt: Date | null; closesAt: Date },
  payload: AssessmentUpdate,
): void {
  if (liveStatus === "draft" || liveStatus === "upcoming") return;

  if (payload.opensAt !== undefined) {
    const nextOpens = new Date(payload.opensAt);
    if (nextOpens.getTime() !== current.opensAt.getTime()) {
      throw new ValidationError("opensAt cannot be changed once the assignment is open.");
    }
  }
  if (payload.closesAt !== undefined) {
    const nextCloses = new Date(payload.closesAt);
    if (nextCloses < current.closesAt) {
      throw new ValidationError("closesAt can only be extended, not moved earlier.");
    }
  }
  if (payload.dueAt !== undefined && payload.dueAt !== null) {
    const nextDue = new Date(payload.dueAt);
    if (current.dueAt && nextDue < current.dueAt) {
      throw new ValidationError("dueAt can only be extended, not moved earlier.");
    }
  }
}

type ManagedAssignment = Awaited<ReturnType<typeof requireManagedAssignment>>;

async function applyAssignmentPatch(
  tx: TransactionClient,
  actor: ActorContext,
  assignment: ManagedAssignment,
  payload: AssessmentUpdate,
) {
  const liveStatus = deriveLiveStatus(assignment, new Date());
  assertFieldsAllowedForStatus(
    liveStatus,
    {
      opensAt: assignment.opensAt,
      dueAt: assignment.dueAt,
      closesAt: assignment.closesAt,
    },
    payload,
  );

  const closesChanged =
    payload.closesAt !== undefined &&
    new Date(payload.closesAt).getTime() !== assignment.closesAt.getTime();
  const opensChanged =
    payload.opensAt !== undefined &&
    new Date(payload.opensAt).getTime() !== assignment.opensAt.getTime();
  const effectiveClosesAt =
    payload.closesAt !== undefined ? new Date(payload.closesAt) : assignment.closesAt;
  const effectiveOpensAt =
    payload.opensAt !== undefined ? new Date(payload.opensAt) : assignment.opensAt;
  let effectiveDueAt = assignment.dueAt;
  if (payload.dueAt !== undefined) {
    effectiveDueAt = payload.dueAt ? new Date(payload.dueAt) : null;
  }

  assertEffectiveTimeWindow({
    start: effectiveOpensAt,
    due: effectiveDueAt,
    end: effectiveClosesAt,
    fields: { start: "opensAt", due: "dueAt", end: "closesAt" },
  });

  const currentRules = adjustmentRulesSchema.parse(assignment.adjustmentRules ?? []);
  let effectiveRules = adjustmentRulesSchema.parse(payload.adjustmentRules ?? currentRules);
  if (payload.latePenalty !== undefined) {
    if (payload.adjustmentRules !== undefined)
      throw new ValidationError("Use either adjustmentRules or latePenalty.");
    const replacement = payload.latePenalty ? [payload.latePenalty] : [];
    const index = currentRules.findIndex((rule) => rule.type !== "time_bonus");
    effectiveRules =
      index < 0
        ? [...currentRules, ...replacement]
        : currentRules.toSpliced(index, 1, ...replacement);
  }
  assertLateSubmissionPolicy(effectiveRules, effectiveDueAt, effectiveClosesAt);
  if (liveStatus === "started") {
    if (JSON.stringify(effectiveRules) !== JSON.stringify(currentRules)) {
      throw new ValidationError(
        "Late penalties cannot be changed once the assignment is open.",
      );
    }
    const currentDue = assignment.dueAt ?? assignment.closesAt;
    if (effectiveDueAt && effectiveDueAt < currentDue) {
      throw new ValidationError("dueAt can only be extended, not moved earlier.");
    }
  }

  const updateData: Prisma.AssessmentUncheckedUpdateInput = stripUndefined({
    title: payload.title,
    summary: payload.summary,
    allowedLanguages: payload.allowedLanguages,
    maxAttemptsPerDay: payload.maxAttemptsPerDay,
    attemptResetMinuteOfDay: payload.attemptResetMinuteOfDay,
  });

  if (payload.opensAt !== undefined) updateData.opensAt = new Date(payload.opensAt);
  if (payload.closesAt !== undefined) updateData.closesAt = new Date(payload.closesAt);
  if (payload.dueAt !== undefined) {
    updateData.dueAt = payload.dueAt ? new Date(payload.dueAt) : null;
  }
  if (payload.adjustmentRules !== undefined || payload.latePenalty !== undefined) {
    updateData.adjustmentRules = effectiveRules;
  }

  const persisted =
    Object.keys(updateData).length > 0
      ? await assessmentRepo.withTx(tx).update(assignment.id, updateData)
      : assignment;

  if (payload.problems !== undefined) {
    const links = await tx.assessmentProblem.findMany({
      where: { assessmentId: assignment.id },
      orderBy: { ordinal: "asc" },
    });
    if (payload.gradingRevision === undefined)
      throw new ValidationError("Grading revision is required.");
    await saveActivityGrading(tx, actor, {
      type: "assignment",
      id: assignment.id,
      problems:
        payload.problems ??
        links.map((p) => ({ problemId: p.problemId, points: Number(p.points) })),
      published: assignment.status === "published",
      allowedLanguages: payload.allowedLanguages ?? assignment.allowedLanguages,
      expectedRevision: payload.gradingRevision,
    });
  }

  return {
    assignment: persisted,
    timerChanged: closesChanged || opensChanged,
  };
}

async function revertAssignmentInTransaction(
  tx: TransactionClient,
  actor: ActorContext,
  assignment: ManagedAssignment,
) {
  if (assignment.status !== "published") {
    throw new ValidationError("Only published assignments can be reverted to draft.");
  }
  if (assignment.opensAt <= new Date()) {
    throw new ValidationError("Cannot revert an assignment that has already opened.");
  }

  await enqueueLifecycleCancellation(tx, {
    type: "assignment",
    input: assignmentDueSoonInput(assignment),
  });
  const reverted = await assessmentRepo.withTx(tx).update(assignment.id, {
    status: "draft",
  });
  await assessmentAuditLogRepo.withTx(tx).create({
    assessmentId: assignment.id,
    courseId: assignment.courseId,
    actorUserId: actor.userId,
    action: "revert_to_draft",
  });
  return reverted;
}

export async function updateAssignmentRecord(
  actor: ActorContext,
  assignmentId: string,
  payload: AssessmentUpdate,
  status?: "draft" | "published",
): Promise<{ id: string }> {
  if (payload.problems)
    await runTransaction((tx) => requireManagedAssignment(tx, actor, assignmentId));
  if (payload.problems)
    await ensurePublicProblemImageInventories(
      payload.problems.map(({ problemId }) => problemId),
    );
  const result = await runTransaction(async (tx) => {
    const current = await requireManagedAssignment(tx, actor, assignmentId);
    const revert = status === "draft" && current.status === "published";
    const publish = status === "published" && current.status === "draft";
    const assignment = revert
      ? await revertAssignmentInTransaction(tx, actor, current)
      : current;
    const patched = Object.values(payload).some((value) => value !== undefined)
      ? await applyAssignmentPatch(tx, actor, assignment, payload)
      : { assignment, timerChanged: false };
    return {
      assignment: publish
        ? await publishAssignmentInTransaction(tx, actor, patched.assignment)
        : patched.assignment,
      timerChanged: patched.timerChanged,
      published: publish,
    };
  });

  if (result.published) {
    await getDomainOrchestration().ensureAssignmentDueSoon(
      assignmentDueSoonInput(result.assignment),
    );
  } else if (result.assignment.status === "published" && result.timerChanged) {
    await getDomainOrchestration().replaceAssignmentDueSoon(
      assignmentDueSoonInput(result.assignment),
    );
  }

  return { id: result.assignment.id };
}

export async function publishAssignment(
  actor: ActorContext,
  assignmentId: string,
): Promise<void> {
  const published = await runTransaction(async (tx) =>
    publishAssignmentInTransaction(
      tx,
      actor,
      await requireManagedAssignment(tx, actor, assignmentId),
    ),
  );

  await getDomainOrchestration().ensureAssignmentDueSoon(assignmentDueSoonInput(published));
}

export async function deleteAssignmentDraft(
  actor: ActorContext,
  assignmentId: string,
): Promise<void> {
  await runTransaction(async (tx) => {
    const assignment = await requireManagedAssignment(tx, actor, assignmentId);

    if (assignment.status !== "draft") {
      throw new ConflictError("Only draft assignments can be deleted.");
    }

    await assessmentAuditLogRepo.withTx(tx).create({
      assessmentId: assignment.id,
      courseId: assignment.courseId,
      actorUserId: actor.userId,
      action: "delete_draft",
    });
    await enqueueLifecycleCancellation(tx, {
      type: "assignment",
      input: assignmentDueSoonInput(assignment),
    });
    await assessmentRepo.withTx(tx).delete(assignment.id);
  });
}

export async function revertAssignmentToDraft(
  actor: ActorContext,
  assignmentId: string,
): Promise<void> {
  await runTransaction(async (tx) =>
    revertAssignmentInTransaction(
      tx,
      actor,
      await requireManagedAssignment(tx, actor, assignmentId),
    ),
  );
}
