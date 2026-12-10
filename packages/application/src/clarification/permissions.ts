import {
  assessmentRepo,
  contestRepo,
  courseMembershipRepo,
  examRepo,
  participationRepo,
} from "@nojv/db";

import { canManageContest } from "../contest/permissions";
import type { ActorContext } from "../shared/actor-context";
import { ForbiddenError, NotFoundError } from "../shared/errors";
import { isCourseStaff } from "../shared/permissions";
import type { ClarificationContext } from "./types";

async function hasContestParticipation(userId: string, contestId: string): Promise<boolean> {
  const ids = await participationRepo.listContestParticipantUserIds(contestId);
  return ids.includes(userId);
}

async function isActiveCourseStudent(userId: string, courseId: string): Promise<boolean> {
  const membership = await courseMembershipRepo.findByComposite(courseId, userId);
  return membership?.status === "active" && membership.role === "student";
}

async function hasExamParticipation(userId: string, examId: string): Promise<boolean> {
  const exam = await examRepo.findById(examId);
  if (!exam || !(await isActiveCourseStudent(userId, exam.courseId))) return false;
  const ids = await participationRepo.listExamParticipantUserIds(examId);
  return ids.includes(userId);
}

async function isActiveStudentInAssignment(
  userId: string,
  assignmentId: string,
): Promise<boolean> {
  const assignment = await assessmentRepo.findByIdWithCourseId(assignmentId);
  if (assignment?.status !== "published") return false;
  return isActiveCourseStudent(userId, assignment.courseId);
}

async function isParticipantOfContext(
  actor: ActorContext,
  context: ClarificationContext,
): Promise<boolean> {
  if (actor.platformRole === "admin") return false;
  switch (context.type) {
    case "contest":
      return hasContestParticipation(actor.userId, context.contestId);
    case "exam":
      return hasExamParticipation(actor.userId, context.examId);
    case "assignment":
      return isActiveStudentInAssignment(actor.userId, context.assignmentId);
  }
}

async function isStaffOfContext(
  actor: ActorContext,
  context: ClarificationContext,
): Promise<boolean> {
  if (actor.platformRole === "admin") return true;
  switch (context.type) {
    case "contest": {
      const contest = await contestRepo.findById(context.contestId);
      return contest != null && canManageContest(actor.userId, contest, actor.platformRole);
    }
    case "exam": {
      const exam = await examRepo.findById(context.examId);
      if (!exam) return false;
      return isCourseStaff(actor.userId, exam.courseId);
    }
    case "assignment": {
      const assignment = await assessmentRepo.findByIdWithCourseId(context.assignmentId);
      if (!assignment) return false;
      return isCourseStaff(actor.userId, assignment.courseId);
    }
  }
}

async function isContextWindowOpen(context: ClarificationContext): Promise<boolean> {
  const now = new Date();
  switch (context.type) {
    case "contest": {
      const contest = await contestRepo.findById(context.contestId);
      if (!contest) return false;
      return now >= contest.startsAt && now <= contest.endsAt;
    }
    case "exam": {
      const exam = await examRepo.findById(context.examId);
      if (!exam) return false;
      return now >= exam.startsAt && now <= exam.endsAt;
    }
    case "assignment": {
      const assignment = await assessmentRepo.findByIdWithCourseId(context.assignmentId);
      if (!assignment) return false;
      return now >= assignment.opensAt && now <= assignment.closesAt;
    }
  }
}

export async function canAskClarification(
  actor: ActorContext,
  context: ClarificationContext,
): Promise<boolean> {
  if (!(await isParticipantOfContext(actor, context))) return false;
  return isContextWindowOpen(context);
}

export async function canAnswerInContext(
  actor: ActorContext,
  context: ClarificationContext,
): Promise<boolean> {
  if (!(await isStaffOfContext(actor, context))) return false;
  return isContextWindowOpen(context);
}

export async function canViewClarifications(
  actor: ActorContext,
  context: ClarificationContext,
): Promise<boolean> {
  if (await isStaffOfContext(actor, context)) return true;
  return isParticipantOfContext(actor, context);
}

export const canSeeAuthor = isStaffOfContext;

export async function assertCourseMemberOfContext(
  actor: ActorContext,
  context: ClarificationContext,
): Promise<void> {
  if (actor.platformRole === "admin" || context.type === "contest") return;
  const courseId =
    context.type === "exam"
      ? (await examRepo.findById(context.examId))?.courseId
      : (await assessmentRepo.findByIdWithCourseId(context.assignmentId))?.courseId;
  if (!courseId) {
    throw new NotFoundError(
      context.type === "exam" ? "Exam not found." : "Assignment not found.",
    );
  }
  const membership = await courseMembershipRepo.findByComposite(courseId, actor.userId);
  if (membership?.status !== "active") {
    throw new ForbiddenError("You are not a member of this course.");
  }
}

export async function assertCanViewClarifications(
  actor: ActorContext,
  context: ClarificationContext,
): Promise<void> {
  if (!(await canViewClarifications(actor, context))) {
    throw new ForbiddenError("Not permitted to view clarifications in this context.");
  }
}
