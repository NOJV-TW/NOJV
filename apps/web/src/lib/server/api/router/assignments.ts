import { courseDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";
import { loadAssignmentAccess, loadCourseAccess } from "#lib/server/course-access.js";

import { api } from "../procedure";

export const assignments = {
  list: api.assignments.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    if (input.courseId) await loadCourseAccess(actor, input.courseId);
    const { rows } = await courseDomain.listAssignmentsAcrossCoursesForUser(actor.userId, {
      status: input.status,
    });
    const items = input.courseId ? rows.filter((row) => row.courseId === input.courseId) : rows;
    return { items, nextCursor: null };
  }),
  get: api.assignments.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { assignment, course, isManager } = await loadAssignmentAccess(
      actor,
      input.assignmentId,
    );
    const detail = await courseDomain.getAssignmentDetail(course.id, assignment.id, {
      viewerUserId: actor.userId,
      isManager,
    });
    return { ...detail, courseTitle: course.title, myScore: detail.viewerScore, isManager };
  }),
};
