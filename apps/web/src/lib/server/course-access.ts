import { courseDomain, ForbiddenError, NotFoundError } from "@nojv/application";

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
