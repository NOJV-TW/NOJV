import {
  isSubmissionPending,
  submissionOperationStatusSchema,
  type SubmissionOperation,
  type JudgeExecutionView,
} from "@nojv/core";
import { problemRepo, submissionRepo } from "@nojv/db";
import type { ActorContext } from "../shared/actor-context";
import { NotFoundError, ValidationError } from "../shared/errors";
import { getJudgeExecutionViews } from "./judge-execution";
import { canOperateOnSubmission } from "./permissions";
import { getSubmissionForActor, readVerdictDetail } from "./details";
import { submissionSummaryResult } from "./operation-state";
import { sanitizeStudentResult } from "./scoring";

async function authorizeOperation(actor: ActorContext, id: string) {
  try {
    return await getSubmissionForActor(actor, id);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    const candidate = await submissionRepo.findById(id);
    if (
      candidate &&
      !candidate.isReferenceSolution &&
      candidate.userId !== actor.userId &&
      (await canOperateOnSubmission(actor, candidate))
    )
      return candidate;
    throw error;
  }
}

async function operationSummary(
  row: Awaited<ReturnType<typeof authorizeOperation>> & { problem?: { title: string } },
  execution: JudgeExecutionView | null = null,
): Promise<SubmissionOperation> {
  const problem = row.problem ?? (await problemRepo.findById(row.problemId));
  if (!problem) throw new NotFoundError("Submission not found.");
  return {
    submissionId: row.id,
    execution,
    problemId: row.problemId,
    problemTitle: problem.title,
    status: submissionOperationStatusSchema.parse(row.status),
    judgeGeneration: row.judgeGeneration,
    updatedAt: row.updatedAt.toISOString(),
    result: submissionSummaryResult(row),
  };
}

export async function getSubmissionOperation(
  actor: ActorContext,
  id: string,
  includeDetail = false,
  includeStaffFeedback = false,
): Promise<SubmissionOperation> {
  const original = await authorizeOperation(actor, id);
  const executions = await getJudgeExecutionViews([original]);
  const operation = await operationSummary(original, executions.get(id) ?? null);
  if (
    !includeDetail ||
    isSubmissionPending(operation.status) ||
    operation.status === "system_error" ||
    !original.verdictDetailStorage
  )
    return operation;
  const detail = await readVerdictDetail(original.verdictDetailStorage);
  const latest = await authorizeOperation(actor, id);
  if (
    latest.judgeGeneration !== original.judgeGeneration ||
    latest.updatedAt.getTime() !== original.updatedAt.getTime() ||
    latest.status !== original.status
  )
    return operationSummary(latest, (await getJudgeExecutionViews([latest])).get(id) ?? null);
  if (detail.verdict !== operation.status) return operation;
  return {
    ...operation,
    result: includeStaffFeedback
      ? detail
      : sanitizeStudentResult(detail, { sampleOnly: original.sampleOnly }),
  };
}

function operationContextKey(row: {
  contestId: string | null;
  assessmentId: string | null;
  examId: string | null;
  problemId: string;
}): string {
  if (row.contestId) return `contest:${row.contestId}`;
  if (row.assessmentId) return `assignment:${row.assessmentId}`;
  if (row.examId) return `exam:${row.examId}`;
  return `problem:${row.problemId}`;
}

export async function listSubmissionOperations(actor: ActorContext, ids: string[]) {
  if (ids.length === 0 || ids.length > 100)
    throw new ValidationError("Between 1 and 100 submission IDs are required.");
  const uniqueIds = [...new Set(ids)];
  const own = await submissionRepo.listByIdsForUserRead({
    ids: uniqueIds,
    userId: actor.userId,
    adminRecovery: actor.platformRole === "admin",
  });
  const available = own.filter((row) => !row.isReferenceSolution);
  const availableIds = new Set(available.map((row) => row.id));
  const remaining = uniqueIds.filter((id) => !availableIds.has(id));
  const candidates = remaining.length
    ? await submissionRepo.listByIdsForStaffRead(remaining)
    : [];
  const contextAccess = new Map<string, Promise<boolean>>();
  for (const row of candidates) {
    if (row.isReferenceSolution) {
      try {
        await getSubmissionForActor(actor, row.id);
        available.push(row);
        availableIds.add(row.id);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
    } else if (row.userId !== actor.userId) {
      const key = operationContextKey(row);
      let access = contextAccess.get(key);
      if (!access) {
        access = canOperateOnSubmission(actor, row);
        contextAccess.set(key, access);
      }
      if (await access) {
        available.push(row);
        availableIds.add(row.id);
      }
    }
  }

  const executions = await getJudgeExecutionViews(available);
  return {
    items: await Promise.all(
      available.map((row) => operationSummary(row, executions.get(row.id) ?? null)),
    ),
    unavailableIds: uniqueIds.filter((id) => !availableIds.has(id)),
  };
}

export async function listPendingSubmissionOperations(actor: ActorContext, cursor?: string) {
  const rows = await submissionRepo.listPendingForUser({
    userId: actor.userId,
    ...(cursor ? { cursor } : {}),
  });
  if (!rows) throw new ValidationError("Invalid submission cursor.");
  const page = rows.slice(0, 50);
  const visible = [];
  for (const row of page) {
    if (row.isReferenceSolution) {
      try {
        await getSubmissionForActor(actor, row.id);
      } catch (error) {
        if (error instanceof NotFoundError) continue;
        throw error;
      }
    }
    visible.push(row);
  }
  const executions = await getJudgeExecutionViews(visible);
  const authorized = await Promise.all(
    visible.map((row) => operationSummary(row, executions.get(row.id) ?? null)),
  );

  return { items: authorized, nextCursor: rows.length > 50 ? (page.at(-1)?.id ?? null) : null };
}
