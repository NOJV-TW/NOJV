import {
  assignmentDomain,
  courseDomain,
  ForbiddenError,
  NotFoundError,
} from "@nojv/application";

import { isCourseManager, isCourseMember, type ActorContext } from "#lib/server/auth.js";

export async function loadCourseAccess(actor: ActorContext, courseId: string) {
  const course = await courseDomain.getCourseHeaderById(courseId, actor.userId);
  if (!course) throw new NotFoundError("Course not found.");
  const isManager = isCourseManager(actor, course);
  if (!isManager && !isCourseMember(actor, course)) {
    throw new ForbiddenError("You are not a member of this course.");
  }
  return { course, isManager };
}

export async function loadAssignmentAccess(actor: ActorContext, assignmentId: string) {
  const assignment = await assignmentDomain.getAssignmentWithCourseId(assignmentId);
  if (!assignment) throw new NotFoundError("Assignment not found.");
  const course = await courseDomain.getCourseHeaderById(assignment.course.id, actor.userId);
  if (!course) throw new NotFoundError("Course not found.");
  const isManager = isCourseManager(actor, course);
  if (!isManager && !isCourseMember(actor, course)) {
    throw new NotFoundError("Assignment not found.");
  }
  if (!isManager) {
    if (assignment.status !== "published") throw new NotFoundError("Assignment not found.");
    if (new Date() > assignment.closesAt && course.archived) {
      throw new ForbiddenError("This assignment is closed.");
    }
  }
  return { assignment, course, isManager };
}
