import {
  courseDomain,
  examDomain,
  ForbiddenError,
  listExamIpViolationsForActor,
  NotFoundError,
  proctoringDomain,
} from "@nojv/application";
import type { RequestEvent } from "@sveltejs/kit";

import {
  isCourseManager,
  isCourseMember,
  requireApiAuth,
  type ActorContext,
} from "#lib/server/auth.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";
import { loadCourseAccess } from "#lib/server/course-access.js";
import { buildAssessmentResults } from "#lib/server/results/assessment.js";

import { api } from "../procedure";
import { examCliForbidden, isCredentialRequest } from "../participant-block";

const e = api.exams;
const COURSE_LIST_LIMIT = 100;

async function requireExamManager(event: RequestEvent, actor: ActorContext, examId: string) {
  const exam = await examDomain.getExamById(examId);
  if (!exam) throw new NotFoundError("Exam not found.");
  const course = await courseDomain.getCourseHeaderById(exam.courseId, actor.userId);
  if (!course) throw new NotFoundError("Exam not found.");
  if (isCourseManager(actor, course)) return exam;
  if (!isCourseMember(actor, course)) {
    throw new ForbiddenError("You are not a member of this course.");
  }
  if (exam.status !== "published") throw new NotFoundError("Exam not found.");
  if (isCredentialRequest(event)) throw examCliForbidden();
  throw new ForbiddenError("Only course staff can manage this exam.");
}

async function loadManagedDetail(actor: ActorContext, examId: string) {
  const detail = await examDomain.getExamDetailPage(examId, {
    viewerUserId: actor.userId,
    isManager: true,
  });
  if (!detail?.manager) throw new NotFoundError("Exam not found.");
  return { ...detail, manager: detail.manager };
}

async function staffExam(actor: ActorContext, examId: string) {
  const detail = await loadManagedDetail(actor, examId);
  return {
    id: detail.id,
    courseId: detail.courseId,
    title: detail.title,
    summary: detail.summary,
    status: detail.status,
    startsAt: detail.startsAt,
    dueAt: detail.dueAt,
    endsAt: detail.endsAt,
    latePenalty: detail.latePenalty,
    scoreboardMode: detail.scoreboardMode,
    allowedLanguages: detail.manager.allowedLanguages,
    submitCooldownSec: detail.submitIntervalSec,
    examPasswordEnabled: detail.manager.examPasswordEnabled,
    pageLockEnabled: detail.pageLockEnabled,
    ipWhitelistEnabled: detail.ipWhitelistEnabled,
    ipWhitelist: detail.manager.ipWhitelist,
    ipBindingEnabled: detail.ipBindingEnabled,
    ipViolationMode: detail.ipViolationMode,
    totalPoints: detail.totalPoints,
    gradingRevision: detail.gradingRevision,
    gradingPending: detail.gradingPending,
    registeredCount: detail.registeredCount ?? 0,
    totalStudents: detail.totalStudents ?? 0,
    problems: detail.problems.map((problem) => ({
      problemId: problem.id,
      letter: problem.letter,
      ordinal: problem.ordinal,
      displayId: problem.displayId,
      title: problem.title,
      points: problem.points,
    })),
  };
}

export const exams = {
  entryAttempt: e.entryAttempt.handler(async ({ context, input }) => {
    const { event } = context;
    const actor = requireApiAuth(event);
    const exam = await examDomain.getExamById(input.examId);
    const course =
      exam && (await courseDomain.getCourseHeaderById(exam.courseId, actor.userId));
    if (!course) throw new NotFoundError("Exam not found.");
    if (isCourseManager(actor, course)) return;
    const cached = event.locals.examGate;
    const verdict =
      cached?.entityId === input.examId
        ? cached.verdict
        : await proctoringDomain.checkProctoringGate({
            entityKind: "exam",
            entityId: input.examId,
            userId: actor.userId,
            ip: getClientIp(event),
            recordIpViolation: true,
          });
    if (!verdict.ok) throw new ForbiddenError("Exam entry unavailable.");
  }),
  list: e.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const matches = (status: string) => input.status === "all" || input.status === status;
    if (input.courseId) {
      const { course, isManager } = await loadCourseAccess(actor, input.courseId);
      const { rows } = await examDomain.listForCourse(course.id, {
        status: "all",
        includeDrafts: isManager,
        forUserId: actor.userId,
        limit: COURSE_LIST_LIMIT,
      });
      return {
        items: rows
          .filter((row) => matches(row.status))
          .map((row) => ({
            id: row.id,
            courseId: course.id,
            courseTitle: course.title,
            title: row.title,
            status: row.status,
            startsAt: row.startsAt,
            endsAt: row.endsAt,
          })),
        nextCursor: null,
      };
    }
    const { rows } = await examDomain.listExamsAcrossCoursesForUser(actor.userId);
    return {
      items: rows
        .filter((row) => matches(row.status))
        .map((row) => ({
          id: row.id,
          courseId: row.courseId,
          courseTitle: row.courseTitle,
          title: row.title,
          status: row.status,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
        })),
      nextCursor: null,
    };
  }),
  get: e.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireExamManager(context.event, actor, input.examId);
    return staffExam(actor, input.examId);
  }),
  create: e.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const created = await examDomain.createExamRecord(actor, input);
    return {
      headers: { location: `/api/exams/${created.id}` },
      body: await staffExam(actor, created.id),
    };
  }),
  update: e.update.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { examId, status, ...changes } = input;
    await requireExamManager(context.event, actor, examId);
    if (Object.values(changes).some((value) => value !== undefined)) {
      await examDomain.updateExamRecord(actor, examId, changes);
    }
    if (status === "published") await examDomain.publishExam(actor, examId);
    return staffExam(actor, examId);
  }),
  delete: e.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireExamManager(context.event, actor, input.examId);
    await examDomain.deleteExamDraft(actor, input.examId);
  }),
  candidates: e.candidates.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const exam = await requireExamManager(context.event, actor, input.examId);
    const items = await examDomain.session.listExamCandidates(exam.id, exam.courseId);
    return { items, nextCursor: null };
  }),
  ipViolations: e.ipViolations.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireExamManager(context.event, actor, input.examId);
    const rows = await listExamIpViolationsForActor(actor, input.examId);
    return {
      items: rows.map(({ displayName, ...row }) => ({ ...row, name: displayName })),
      nextCursor: null,
    };
  }),
  resetIpBinding: e.resetIpBinding.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireExamManager(context.event, actor, input.examId);
    await examDomain.session.resetStudentIpBinding(actor, {
      examId: input.examId,
      targetUserId: input.userId,
    });
  }),
  releaseSession: e.releaseSession.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireExamManager(context.event, actor, input.examId);
    await examDomain.session.releaseSessionAsInstructor(actor, {
      examId: input.examId,
      targetUserId: input.userId,
    });
  }),
  results: e.results.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await requireExamManager(context.event, actor, input.examId);
    const detail = await loadManagedDetail(actor, input.examId);
    const matrix = await examDomain.buildExamDetailMatrix(input.examId, detail);
    const stats = buildAssessmentResults(matrix);
    return {
      problems: matrix.problems.map(({ problemId, letter, title, points }) => ({
        problemId,
        letter,
        title,
        points,
      })),
      rows: matrix.rows.map((row) => ({
        membershipId: row.courseMembershipId,
        userId: row.userId,
        username: row.handle,
        name: row.displayName,
        total: row.total,
        cells: row.cells.map(({ problemId, score, attempts, state }) => ({
          problemId,
          score,
          attempts,
          state,
        })),
      })),
      stats: {
        studentCount: matrix.studentCount,
        submitted: stats.submitted,
        totalPoints: matrix.totalPoints,
        average: stats.classAvg,
        median: stats.median,
        max: stats.max,
        min: stats.min,
      },
    };
  }),
};
