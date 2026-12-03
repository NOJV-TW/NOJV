import { activityScore, sumActivityScores } from "../scoring/activity-points";
import {
  courseMembershipRepo,
  examRepo,
  gradingRepo,
  participationRepo,
  submissionRepo,
} from "@nojv/db";
import {
  extractLatePenalty,
  type LatePenaltyRule,
  type ContestScoringMode,
  type Language,
  type ScoreboardMode,
} from "@nojv/core";

import { getOverridesForContext } from "../scoring/resolve-final-score";
import { getProblemTotalScores, requireProblemTotalScore } from "../problem/total-score";
import { hidesProblemsBeforeStart } from "../shared/activity-visibility";
import { getSubmitCooldownFloorSec } from "../shared/submit-cooldown";

export type ExamDetailStatus = "draft" | "upcoming" | "running" | "ended";

export type ExamProblemViewerState = "ac" | "partial" | "zero" | "empty";

export interface ExamDetailProblem {
  id: string;
  displayId: number | null;
  title: string;
  difficulty: "easy" | "medium" | "hard";
  points: number;
  rawMaxScore: number;
  ordinal: number;
  letter: string;
  viewerState: ExamProblemViewerState | null;
}

export interface ExamRosterEntry {
  userId: string;
  name: string;
  handle: string | null;
  status: "registered" | "active" | "submitted" | "disqualified";
}

export interface ExamDetailManagerFields {
  rawStatus: "draft" | "published";
  examPasswordEnabled: boolean;
  examPasswordLockedAt: string | null;
  ipWhitelist: string[];
  allowedLanguages: Language[];
  submitCooldownSec: number;
}

export interface ExamDetailPage {
  id: string;
  courseId: string;
  title: string;
  summary: string;
  startsAt: string;
  endsAt: string;
  dueAt: string | null;
  latePenalty: LatePenaltyRule | null;
  status: ExamDetailStatus;
  scoringMode: ContestScoringMode;
  scoreboardMode: ScoreboardMode;
  pageLockEnabled: boolean;
  ipBindingEnabled: boolean;
  ipWhitelistEnabled: boolean;
  ipWhitelistCount: number;
  submitIntervalSec: number;
  ipViolationMode: "block" | "notify";
  problems: ExamDetailProblem[];
  registeredCount: number | null;
  totalStudents: number | null;
  viewerScore: number | null;
  totalPoints: number;
  allowedLanguages: Language[];
  gradingRevision: number;
  gradingPending: boolean;
  roster: ExamRosterEntry[] | null;
  manager: ExamDetailManagerFields | null;
}

export interface GetExamDetailPageOptions {
  viewerUserId: string;
  isManager: boolean;
  now?: Date;
}

function letterFromOrdinal(ordinal: number): string {
  const idx = ordinal - 1;
  if (idx < 0 || idx >= 26) return String(ordinal);
  return String.fromCodePoint(65 + idx);
}

function deriveStatus(
  raw: "draft" | "published",
  startsAt: Date,
  endsAt: Date,
  now: Date,
): ExamDetailStatus {
  if (raw === "draft") return "draft";
  if (now < startsAt) return "upcoming";
  if (now >= endsAt) return "ended";
  return "running";
}

type ExamDetailData = NonNullable<
  Awaited<ReturnType<typeof examRepo.findDetailForRegistrationPage>>
>;
type ExamDetailProblemRow = ExamDetailData["problems"][number];

export function resolveScoredState(score: number, points: number): ExamProblemViewerState {
  if (score >= points) return "ac";
  if (score > 0) return "partial";
  return "zero";
}

async function computeViewerScores(
  examId: string,
  viewerUserId: string,
  courseMembershipId: string | null,
  problemRows: ExamDetailProblemRow[],
  maxByProblem: Map<string, number>,
  endsAt: Date,
): Promise<{
  viewerStateByProblem: Map<string, ExamProblemViewerState>;
  viewerTotalScore: number;
}> {
  const problemIds = problemRows.map((ep) => ep.problem.id);
  const [grouped, overrides] = await Promise.all([
    submissionRepo.groupByUserAndProblem({
      examId,
      userId: viewerUserId,
      problemId: { in: problemIds },
      sampleOnly: false,
      createdAt: { lt: endsAt },
    }),
    getOverridesForContext({ type: "exam", examId }),
  ]);

  const bestByProblem = new Map<string, { best: number; count: number }>();
  for (const g of grouped) {
    bestByProblem.set(g.problemId, { best: g._max.score ?? 0, count: g._count.id });
  }

  const viewerStateByProblem = new Map<string, ExamProblemViewerState>();
  const scores: ReturnType<typeof activityScore>[] = [];
  for (const ep of problemRows) {
    const max = requireProblemTotalScore(maxByProblem, ep.problem.id);
    const override =
      courseMembershipId === null
        ? undefined
        : overrides.get(`${courseMembershipId}::${ep.problem.id}`);
    const hit = bestByProblem.get(ep.problem.id);
    let score: number;
    let state: ExamProblemViewerState;
    if (override !== undefined) {
      score = override;
      state = resolveScoredState(override, max);
    } else if (!hit || hit.count === 0) {
      score = 0;
      state = "empty";
    } else {
      score = hit.best;
      state = resolveScoredState(hit.best, max);
    }
    viewerStateByProblem.set(ep.problem.id, state);
    scores.push(activityScore(score, max, ep.points));
  }

  return { viewerStateByProblem, viewerTotalScore: sumActivityScores(scores) };
}

// intentional-nullable: Missing exams and unpublished drafts are hidden from non-managers as not-found.
export async function getExamDetailPage(
  examId: string,
  options: GetExamDetailPageOptions,
): Promise<ExamDetailPage | null> {
  const now = options.now ?? new Date();
  const exam = await examRepo.findDetailForRegistrationPage(examId);
  if (!exam) return null;

  if (exam.status === "draft" && !options.isManager) return null;

  const [roster, students] = await Promise.all([
    options.isManager
      ? participationRepo.listExamParticipantsWithUser(examId)
      : Promise.resolve(null),
    courseMembershipRepo.findStudents(exam.courseId),
  ]);

  const derivedStatus = deriveStatus(exam.status, exam.startsAt, exam.endsAt, now);

  const hideProblemsFromViewer =
    hidesProblemsBeforeStart(options.isManager, exam.startsAt, now) ||
    (!options.isManager && exam.course.archived);

  const problemRows = hideProblemsFromViewer ? [] : exam.problems;

  const maxByProblem = await getProblemTotalScores(problemRows.map((ep) => ep.problem.id));
  const maxFor = (ep: ExamDetailProblemRow) =>
    requireProblemTotalScore(maxByProblem, ep.problem.id);

  const enrichWithViewerScores =
    !options.isManager && derivedStatus === "ended" && problemRows.length > 0;

  const viewerScores = enrichWithViewerScores
    ? await computeViewerScores(
        examId,
        options.viewerUserId,
        students.find((s) => s.userId === options.viewerUserId)?.id ?? null,
        problemRows,
        maxByProblem,
        exam.endsAt,
      )
    : {
        viewerStateByProblem: new Map<string, ExamProblemViewerState>(),
        viewerTotalScore: null,
      };
  const { viewerStateByProblem, viewerTotalScore } = viewerScores;

  const problems: ExamDetailProblem[] = problemRows.map((ep) => ({
    id: ep.problem.id,
    displayId: ep.problem.displayId,
    title: ep.problem.title,
    difficulty: ep.problem.difficulty,
    points: Number(ep.points),
    rawMaxScore: maxFor(ep),
    ordinal: ep.ordinal,
    letter: letterFromOrdinal(ep.ordinal),
    viewerState: viewerStateByProblem.get(ep.problem.id) ?? null,
  }));

  const totalPoints = Number(exam.totalPoints);

  const rosterMapped: ExamRosterEntry[] | null =
    roster === null
      ? null
      : roster.map((p) => ({
          userId: p.user.id,
          name: p.user.name,
          handle: p.user.username,
          status: p.status,
        }));

  const manager: ExamDetailManagerFields | null = options.isManager
    ? {
        rawStatus: exam.status,
        examPasswordEnabled: exam.examPasswordEnabled,
        examPasswordLockedAt: exam.examPasswordLockedAt?.toISOString() ?? null,
        ipWhitelist: exam.ipWhitelist,
        allowedLanguages: exam.allowedLanguages,
        submitCooldownSec: exam.submitCooldownSec,
      }
    : null;

  return {
    id: exam.id,
    courseId: exam.courseId,
    title: exam.title,
    summary: exam.summary,
    startsAt: exam.startsAt.toISOString(),
    endsAt: exam.endsAt.toISOString(),
    dueAt: exam.dueAt?.toISOString() ?? null,
    latePenalty: extractLatePenalty(exam.adjustmentRules),
    status: derivedStatus,
    scoringMode: exam.scoringMode,
    scoreboardMode: exam.scoreboardMode,
    pageLockEnabled: exam.pageLockEnabled,
    ipBindingEnabled: exam.ipBindingEnabled,
    ipWhitelistEnabled: exam.ipWhitelistEnabled,
    ipWhitelistCount: exam.ipWhitelist.length,
    submitIntervalSec: Math.max(exam.submitCooldownSec, getSubmitCooldownFloorSec()),
    ipViolationMode: exam.ipViolationMode,
    problems,
    registeredCount: options.isManager ? exam._count.participations : null,
    totalStudents: options.isManager ? students.length : null,
    viewerScore: viewerTotalScore,
    totalPoints,
    allowedLanguages: exam.allowedLanguages,
    gradingRevision: exam.gradingRevision,
    gradingPending: (await gradingRepo.countPendingExam(exam.id, exam.gradingRevision)) > 0,
    roster: rosterMapped,
    manager,
  };
}
