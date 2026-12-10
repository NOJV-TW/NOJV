import { ensurePublicProblemImageInventories } from "../shared/uploaded-image";
import {
  contestProblemRepo,
  contestRepo,
  participationRepo,
  runTransaction,
  type Prisma,
  type TransactionClient,
} from "@nojv/db";
import {
  contestScoringModeSchema,
  languageSchema,
  scoreboardModeSchema,
  slugSchema,
  type ContestCreate,
  type ContestProblemInput,
  type ContestScoringMode,
  type ContestUpdate,
  type ContestLifecycleInput,
  type Language,
  type PlatformRole,
} from "@nojv/core";
import { z } from "zod";

export const contestFormSchema = z
  .object({
    allowedLanguages: z.array(languageSchema).max(8).default([]),
    endsAt: z.string().min(1),
    frozenAt: z.string().optional(),
    freezeMinutes: z.coerce.number().int().min(1).max(10_080).optional(),
    inviteCode: z.string().max(32).optional(),
    isPublic: z.boolean().default(true),
    problems: z
      .array(
        z.object({
          problemId: z.string().trim().min(1),
          points: z.coerce.number().int().min(1).max(100_000).default(100),
        }),
      )
      .min(1)
      .max(32)
      .default([{ problemId: "", points: 100 }]),
    scoreboardMode: scoreboardModeSchema.default("live"),
    scoringMode: contestScoringModeSchema.default("problem_count"),
    id: slugSchema,
    startsAt: z.string().min(1),
    submitCooldownSec: z.coerce.number().int().min(0).max(3600).default(0),
    penaltyMinutesPerWrong: z.coerce.number().int().min(0).max(1440).default(20),
    summary: z.string().min(8).max(4_000),
    title: z.string().min(3).max(120),
  })
  .superRefine((data, ctx) => {
    if (!data.isPublic && (data.inviteCode ?? "").trim().length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Invite code is required for private contests.",
        path: ["inviteCode"],
      });
    }
    if (
      data.scoreboardMode === "frozen" &&
      data.freezeMinutes == null &&
      (data.frozenAt ?? "").trim().length === 0
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Freeze time is required when the scoreboard mode is frozen.",
        path: ["freezeMinutes"],
      });
    }
  });

import type { ActorContext } from "../shared/actor-context";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../shared/errors";
import { requireContest, requireUser } from "../shared/require";
import { canManageContest } from "./permissions";
import { canEditProblem } from "../shared/permissions";
import { assertProblemHasWorkspaceForLanguages } from "../problem/permissions";
import { resolveActivityProblems } from "../problem/fork";
import { getProblemTotalScore } from "../problem/total-score";
import { stripUndefined } from "../shared/strip-undefined";
import { getDomainOrchestration } from "../shared/orchestration";
import { assertEffectiveTimeWindow } from "../shared/effective-time-window";
import { contestLifecycleInput } from "../shared/lifecycle-input";
import { enqueueLifecycleCancellation } from "../shared/lifecycle-cancellation";

export type { ActorContext };

async function matchesAttachedProblems(
  tx: TransactionClient,
  contest: { id: string; scoringMode: string },
  problems: ContestProblemInput[],
): Promise<boolean> {
  const attached = await tx.contestProblem.findMany({
    where: { contestId: contest.id },
    orderBy: { ordinal: "asc" },
    select: { problemId: true, points: true },
  });
  return (
    attached.length === problems.length &&
    attached.every((row, index) => {
      const requested = problems[index];
      return (
        row.problemId === requested?.problemId &&
        (contest.scoringMode !== "weighted_count" || row.points === requested.points)
      );
    })
  );
}

async function resolveAndAttachContestProblems(
  tx: TransactionClient,
  actor: ActorContext,
  contestId: string,
  problems: ContestProblemInput[],
  allowedLanguages: Language[],
  scoringMode: ContestScoringMode,
) {
  const existing = await tx.contestProblem.findMany({
    where: { contestId },
    select: { problemId: true },
  });
  const resolved = await resolveActivityProblems(
    tx,
    actor,
    problems.map((problem) => problem.problemId),
    { existingProblemIds: existing.map(({ problemId }) => problemId) },
  );

  if (allowedLanguages.length > 0) {
    await Promise.all(
      resolved.map((problem) =>
        assertProblemHasWorkspaceForLanguages(tx, problem.id, allowedLanguages),
      ),
    );
  }

  await contestProblemRepo.withTx(tx).deleteByContestId(contestId);
  await Promise.all(
    problems.map(async (entry, index) => {
      const problem = resolved[index];
      if (!problem) throw new NotFoundError(`Problem not found: ${entry.problemId}`);
      const points =
        scoringMode === "weighted_count"
          ? entry.points
          : await getProblemTotalScore(tx, problem);
      await contestProblemRepo.withTx(tx).create({
        contestId,
        ordinal: index + 1,
        points,
        problemId: problem.id,
      });
    }),
  );
}

export async function ensureContestParticipation(
  tx: TransactionClient,
  userId: string,
  contestId: string,
  platformRole?: PlatformRole | null,
  now: Date = new Date(),
) {
  const contest = await requireContest(tx, contestId);

  if (contest.visibility !== "published") {
    throw new NotFoundError(`Contest not found: ${contestId}`);
  }

  if (now < contest.startsAt) {
    throw new ForbiddenError("Contest has not started yet.", { code: "window_not_open" });
  }
  if (now >= contest.endsAt) {
    throw new ForbiddenError("Contest has ended.", { code: "window_closed" });
  }

  if (!canManageContest(userId, contest, platformRole)) {
    const existing = await participationRepo
      .withTx(tx)
      .findContestParticipation(contestId, userId);
    if (!existing) {
      throw new ForbiddenError("You must join the contest before submitting.");
    }
  }

  const participation = await participationRepo
    .withTx(tx)
    .upsertContestActive(contest.id, userId, now);

  return { contest, participation };
}

export async function createContestRecord(
  actor: ActorContext,
  payload: ContestCreate,
  options: { draft?: boolean } = {},
) {
  if (!canEditProblem(actor.platformRole)) {
    throw new ForbiddenError("Only teachers and admins can create contests.");
  }

  await ensurePublicProblemImageInventories(payload.problems.map(({ problemId }) => problemId));
  const contest = await runTransaction(async (tx) => {
    const existing = await contestRepo.withTx(tx).findById(payload.id);

    if (existing) {
      throw new ConflictError(`Contest id already exists: ${payload.id}`);
    }

    await requireUser(tx, actor.userId);

    const inviteCode = payload.inviteCode ?? null;

    const contest = await contestRepo.withTx(tx).create({
      allowedLanguages: payload.allowedLanguages,
      inviteCode,
      createdByUserId: actor.userId,
      endsAt: new Date(payload.endsAt),
      frozenAt: payload.frozenAt ? new Date(payload.frozenAt) : null,
      scoreboardMode: payload.scoreboardMode,
      scoringMode: payload.scoringMode,
      id: payload.id,
      startsAt: new Date(payload.startsAt),
      submitCooldownSec: payload.submitCooldownSec,
      penaltyMinutesPerWrong: payload.penaltyMinutesPerWrong,
      summary: payload.summary,
      title: payload.title,
      visibility: options.draft ? "draft" : "published",
    });

    await resolveAndAttachContestProblems(
      tx,
      actor,
      contest.id,
      payload.problems,
      payload.allowedLanguages,
      payload.scoringMode,
    );

    return contest;
  });

  if (contest.visibility === "published") {
    await getDomainOrchestration().ensureContestLifecycle(contestLifecycleInput(contest));
  }
  return contest;
}

export async function joinContestByCode(
  actor: ActorContext,
  code: string,
): Promise<{ contestId: string }> {
  const contest = await contestRepo.findByInviteCode(code);
  if (contest?.visibility !== "published") {
    throw new NotFoundError("No contest matches that invite code.");
  }

  await runTransaction(async (tx) => {
    await requireUser(tx, actor.userId);
    await participationRepo.withTx(tx).upsertContestRegistered(contest.id, actor.userId);
  });

  return { contestId: contest.id };
}

export async function joinContest(actor: ActorContext, contestId: string, inviteCode?: string) {
  return runTransaction(async (tx) => {
    const contest = await requireContest(tx, contestId);
    if (contest.visibility !== "published") {
      throw new NotFoundError(`Contest not found: ${contestId}`);
    }
    const existing = await participationRepo
      .withTx(tx)
      .findContestParticipation(contest.id, actor.userId);
    if (existing) return { contestId, status: existing.status };
    if (contest.inviteCode && contest.inviteCode !== inviteCode) {
      throw new ForbiddenError("This contest requires an invite code to join.", {
        code: "invite_code_required",
      });
    }
    if (new Date() >= contest.endsAt) {
      throw new ForbiddenError("Contest has ended.", { code: "window_closed" });
    }
    await requireUser(tx, actor.userId);
    const row = await participationRepo
      .withTx(tx)
      .upsertContestRegistered(contest.id, actor.userId);
    return { contestId, status: row.status };
  });
}

export async function withdrawContestRegistration(
  actor: ActorContext,
  contestId: string,
): Promise<void> {
  await runTransaction(async (tx) => {
    const contest = await requireContest(tx, contestId);
    const existing = await participationRepo
      .withTx(tx)
      .findContestParticipation(contest.id, actor.userId);
    if (!existing) return;
    if (existing.status !== "registered" || new Date() >= contest.startsAt) {
      throw new ConflictError(
        "A registration can only be withdrawn before the contest starts.",
        {
          code: "window_closed",
        },
      );
    }
    await participationRepo.withTx(tx).deleteContestRegistration(contest.id, actor.userId);
  });
}

export async function updateContestRecord(
  actor: ActorContext,
  contestId: string,
  payload: ContestUpdate,
  options: { publish?: boolean } = {},
) {
  if (payload.problems) {
    const contest = await contestRepo.findById(contestId);
    if (!contest) throw new NotFoundError(`Contest not found: ${contestId}`);
    if (contest.createdByUserId !== actor.userId && actor.platformRole !== "admin")
      throw new ForbiddenError("You do not have permission to edit this contest.");
  }
  if (payload.problems)
    await ensurePublicProblemImageInventories(
      payload.problems.map(({ problemId }) => problemId),
    );
  const result = await runTransaction(async (tx) => {
    await contestRepo.withTx(tx).lockForUpdate(contestId);
    const contest = await requireContest(tx, contestId);

    if (contest.createdByUserId !== actor.userId && actor.platformRole !== "admin") {
      throw new ForbiddenError("You do not have permission to edit this contest.");
    }

    const editable = contest.visibility === "draft" || contest.startsAt > new Date();
    if (
      payload.problems !== undefined &&
      !editable &&
      !(await matchesAttachedProblems(tx, contest, payload.problems))
    ) {
      throw new ConflictError("Contest problems cannot be changed after the contest starts.", {
        code: "window_closed",
      });
    }

    const updateData: Prisma.ContestUncheckedUpdateInput = stripUndefined({
      title: payload.title,
      summary: payload.summary,
      scoringMode: payload.scoringMode,
      submitCooldownSec: payload.submitCooldownSec,
      penaltyMinutesPerWrong: payload.penaltyMinutesPerWrong,
      allowedLanguages: payload.allowedLanguages,
      scoreboardMode: payload.scoreboardMode,
    });

    if (payload.startsAt !== undefined) updateData.startsAt = new Date(payload.startsAt);
    if (payload.endsAt !== undefined) updateData.endsAt = new Date(payload.endsAt);
    if (payload.frozenAt !== undefined) {
      updateData.frozenAt = payload.frozenAt ? new Date(payload.frozenAt) : null;
    }

    assertEffectiveTimeWindow({
      start: payload.startsAt === undefined ? contest.startsAt : new Date(payload.startsAt),
      end: payload.endsAt === undefined ? contest.endsAt : new Date(payload.endsAt),
      fields: { start: "startsAt", end: "endsAt" },
    });

    const timerChanged =
      (payload.startsAt !== undefined &&
        new Date(payload.startsAt).getTime() !== contest.startsAt.getTime()) ||
      (payload.endsAt !== undefined &&
        new Date(payload.endsAt).getTime() !== contest.endsAt.getTime()) ||
      (payload.frozenAt !== undefined &&
        (payload.frozenAt ? new Date(payload.frozenAt).getTime() : null) !==
          (contest.frozenAt?.getTime() ?? null)) ||
      (payload.scoreboardMode !== undefined &&
        payload.scoreboardMode !== contest.scoreboardMode);

    const persisted =
      Object.keys(updateData).length > 0
        ? await contestRepo.withTx(tx).update(contest.id, updateData)
        : contest;

    if (payload.problems !== undefined && editable) {
      const enforcedLanguages = payload.allowedLanguages ?? contest.allowedLanguages;
      await resolveAndAttachContestProblems(
        tx,
        actor,
        contest.id,
        payload.problems,
        enforcedLanguages,
        payload.scoringMode ?? contest.scoringMode,
      );
    }

    return {
      contest: options.publish ? await publishContestInTransaction(tx, persisted) : persisted,
      timerChanged,
    };
  });

  if (options.publish) {
    await getDomainOrchestration().ensureContestLifecycle(
      contestLifecycleInput(result.contest),
    );
  } else if (result.contest.visibility === "published" && result.timerChanged) {
    await getDomainOrchestration().replaceContestLifecycle(
      contestLifecycleInput(result.contest),
    );
  }

  return { id: result.contest.id };
}

function matchesLifecycle(
  contest: {
    visibility: string;
    scheduleRevision: number;
    timerFingerprint: string;
  } | null,
  input: ContestLifecycleInput,
): boolean {
  return (
    contest?.visibility === "published" &&
    contest.scheduleRevision === input.scheduleRevision &&
    contest.timerFingerprint === input.timerFingerprint
  );
}

export async function activateContest(
  input: ContestLifecycleInput,
  now = new Date(),
): Promise<boolean> {
  return runTransaction(async (tx) => {
    await contestRepo.withTx(tx).lockForUpdate(input.contestId);
    const contest = await contestRepo.withTx(tx).findById(input.contestId);
    return matchesLifecycle(contest, input) && Date.parse(input.startsAt) <= now.getTime();
  });
}

async function assertContestManageable(
  tx: TransactionClient,
  actor: ActorContext,
  contestId: string,
) {
  const contest = await requireContest(tx, contestId);
  if (contest.createdByUserId !== actor.userId && actor.platformRole !== "admin") {
    throw new ForbiddenError("You do not have permission to manage this contest.");
  }
  return contest;
}

async function publishContestInTransaction(
  tx: TransactionClient,
  contest: {
    id: string;
    visibility: string;
    allowedLanguages: readonly string[];
    startsAt: Date;
    endsAt: Date;
  },
) {
  if (contest.visibility !== "draft") {
    throw new ValidationError("Only draft contests can be published.");
  }

  const problemCount = await contestProblemRepo.withTx(tx).countByContestId(contest.id);
  if (problemCount === 0) {
    throw new ValidationError("Add at least one problem before publishing.");
  }
  if (contest.allowedLanguages.length === 0) {
    throw new ValidationError("Select at least one allowed language before publishing.");
  }
  assertEffectiveTimeWindow({
    start: contest.startsAt,
    end: contest.endsAt,
    fields: { start: "startsAt", end: "endsAt" },
  });
  if (contest.endsAt <= new Date()) {
    throw new ValidationError("End time must be in the future.");
  }

  return contestRepo.withTx(tx).update(contest.id, { visibility: "published" });
}

export async function publishContest(actor: ActorContext, contestId: string): Promise<void> {
  const published = await runTransaction(async (tx) => {
    await contestRepo.withTx(tx).lockForUpdate(contestId);
    return publishContestInTransaction(tx, await assertContestManageable(tx, actor, contestId));
  });

  await getDomainOrchestration().ensureContestLifecycle(contestLifecycleInput(published));
}

export async function deleteContestDraft(
  actor: ActorContext,
  contestId: string,
): Promise<void> {
  await runTransaction(async (tx) => {
    await contestRepo.withTx(tx).lockForUpdate(contestId);
    const contest = await assertContestManageable(tx, actor, contestId);

    if (contest.visibility !== "draft") {
      throw new ValidationError("Only draft contests can be deleted.");
    }

    await enqueueLifecycleCancellation(tx, {
      type: "contest",
      input: contestLifecycleInput(contest),
    });
    await contestRepo.withTx(tx).delete(contest.id);
  });
}

export async function freezeContestBoard(
  input: ContestLifecycleInput,
  now = new Date(),
): Promise<boolean> {
  return runTransaction(async (tx) => {
    await contestRepo.withTx(tx).lockForUpdate(input.contestId);
    const contest = await contestRepo.withTx(tx).findById(input.contestId);
    if (
      !contest ||
      !matchesLifecycle(contest, input) ||
      input.scoreboardMode !== "frozen" ||
      input.frozenAt === null ||
      Date.parse(input.frozenAt) > now.getTime()
    ) {
      return false;
    }
    if (!contest.frozenBoard) {
      await contestRepo.withTx(tx).update(input.contestId, { frozenBoard: true });
    }
    return true;
  });
}

export async function finalizeContest(
  input: ContestLifecycleInput,
  now = new Date(),
): Promise<boolean> {
  return runTransaction(async (tx) => {
    await contestRepo.withTx(tx).lockForUpdate(input.contestId);
    const contest = await contestRepo.withTx(tx).findById(input.contestId);
    if (
      !contest ||
      !matchesLifecycle(contest, input) ||
      Date.parse(input.endsAt) > now.getTime()
    ) {
      return false;
    }
    if (contest.frozenBoard) {
      await contestRepo.withTx(tx).update(input.contestId, { frozenBoard: false });
    }
    return true;
  });
}
