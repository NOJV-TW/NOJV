import {
  DEFAULT_SUBMISSION_PENDING_TIMEOUT_MINUTES,
  submissionPendingTimeoutMinutesSchema,
} from "@nojv/core";
import {
  authCleanupRepo,
  deviceAuthorizationRepo,
  submissionRejudgeLogRepo,
  submissionRepo,
  prismaAdapterClient as db,
} from "@nojv/db";

import { reconcileJudgeExecutions } from "./judge-recovery";
import { toJsonValue } from "../shared/to-json-value";
import { deriveSystemErrorVerdictSummary } from "./verdict-summary";

const REJUDGE_LOG_RETENTION_DAYS = 90;

export function getSubmissionPendingTimeoutMinutes(): number {
  const parsed = submissionPendingTimeoutMinutesSchema.safeParse(
    process.env.SUBMISSION_PENDING_TIMEOUT_MINUTES,
  );
  return parsed.success ? parsed.data : DEFAULT_SUBMISSION_PENDING_TIMEOUT_MINUTES;
}

export interface SweepStaleSubmissionsResult {
  scanned: number;
  killed: number;
  failed: number;
  skipped: number;
  rejudgeLogsPruned: number;
  expiredSessionsPruned: number;
  expiredVerificationsPruned: number;
}

export async function sweepStaleSubmissions(): Promise<SweepStaleSubmissionsResult> {
  await reconcileJudgeExecutions();
  const timeoutMinutes = getSubmissionPendingTimeoutMinutes();
  const cutoff = new Date(Date.now() - timeoutMinutes * 60_000);
  const stale = await submissionRepo.findStalePendingIds(cutoff);

  const openRejudgeLogs = (
    await submissionRejudgeLogRepo.listForSubmissionIds(stale.map((s) => s.id))
  ).filter((log) => log.newVerdict === null);
  const recentRejudgeSubmissionIds = new Set(
    openRejudgeLogs.filter((log) => log.createdAt >= cutoff).map((log) => log.submissionId),
  );

  let killed = 0;
  let failed = 0;
  let skipped = 0;
  for (const { id, status } of stale) {
    if (recentRejudgeSubmissionIds.has(id)) {
      skipped += 1;
      continue;
    }
    try {
      const execution = await db.judgeExecution.findFirst({
        where: { submissionId: id },
        orderBy: { generation: "desc" },
      });
      if (execution) {
        skipped += 1;
        continue;
      }
      const updated = await db.submission.updateMany({
        where: {
          id,
          updatedAt: { lt: cutoff },
          status: { in: ["pending_upload", "queued", "compiling", "running"] },
        },
        data: {
          activeJudgeRunId: null,
          status: "system_error",
          verdictSummary: toJsonValue(
            deriveSystemErrorVerdictSummary(
              status === "pending_upload"
                ? "Submission upload did not complete. Please submit again."
                : "Original judge version is unavailable for this legacy submission. A teacher rejudge is required to select a new version.",
            ),
          ),
        },
      });
      killed += updated.count;
    } catch (error) {
      console.error("Failed to reconcile stale submission", { submissionId: id }, error);
      failed += 1;
    }
  }

  const rejudgeRetentionCutoff = new Date(
    Date.now() - REJUDGE_LOG_RETENTION_DAYS * 24 * 60 * 60_000,
  );
  const pruned = await submissionRejudgeLogRepo.deleteOlderThan(rejudgeRetentionCutoff);

  const now = new Date();
  const expiredSessions = await authCleanupRepo.deleteExpiredSessions(now);
  const expiredVerifications = await authCleanupRepo.deleteExpiredVerifications(now);
  await deviceAuthorizationRepo.deleteExpired(now);

  return {
    scanned: stale.length,
    killed,
    failed,
    skipped,
    rejudgeLogsPruned: pruned.count,
    expiredSessionsPruned: expiredSessions.count,
    expiredVerificationsPruned: expiredVerifications.count,
  };
}
