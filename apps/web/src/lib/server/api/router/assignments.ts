import { assignmentDomain, courseDomain, ForbiddenError } from "@nojv/application";
import { courseAssignmentFormSchema } from "@nojv/core";

import { requireApiAuth, type ActorContext } from "#lib/server/auth.js";
import { loadAssignmentAccess, loadCourseAccess } from "#lib/server/course-access.js";

import { api } from "../procedure";

const a = api.assignments;

async function assignmentView(actor: ActorContext, assignmentId: string) {
  const { assignment, course, isManager } = await loadAssignmentAccess(actor, assignmentId);
  const detail = await courseDomain.getAssignmentDetail(course.id, assignment.id, {
    viewerUserId: actor.userId,
    isManager,
  });
  return { ...detail, courseTitle: course.title, myScore: detail.viewerScore, isManager };
}

export const assignments = {
  list: a.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    if (input.courseId) await loadCourseAccess(actor, input.courseId);
    const { rows } = await courseDomain.listAssignmentsAcrossCoursesForUser(actor.userId, {
      status: input.status,
    });
    const items = input.courseId ? rows.filter((row) => row.courseId === input.courseId) : rows;
    return { items, nextCursor: null };
  }),
  get: a.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return assignmentView(actor, input.assignmentId);
  }),
  create: a.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const lateWindow = input.closesAt !== undefined && input.closesAt !== input.dueAt;
    const form = courseAssignmentFormSchema.parse({
      courseId: input.courseId,
      title: input.title,
      opensAt: input.opensAt,
      dueAt: input.dueAt,
      closesAt: lateWindow ? input.closesAt : "",
      allowLateSubmissions: lateWindow,
      latePenalty: lateWindow ? input.latePenalty : null,
      allowedLanguages: input.allowedLanguages,
      maxAttemptsPerDay: input.maxAttemptsPerDay,
      attemptResetMinuteOfDay: input.attemptResetMinuteOfDay,
      problems: input.problems,
      status: input.status,
    });
    const created = await courseDomain.createCourseAssignmentRecord(
      actor,
      input.courseId,
      form,
    );
    return {
      headers: { location: `/api/assignments/${created.id}` },
      body: await assignmentView(actor, created.id),
    };
  }),
  update: a.update.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { assignmentId, status, ...patch } = input;
    const { assignment, isManager } = await loadAssignmentAccess(actor, assignmentId);
    if (!isManager) throw new ForbiddenError("Only course staff can edit assignments.");
    if (status === "draft" && assignment.status === "published") {
      await assignmentDomain.revertAssignmentToDraft(actor, assignmentId);
    }
    if (Object.keys(patch).length > 0) {
      await assignmentDomain.updateAssignmentRecord(actor, assignmentId, patch);
    }
    if (status === "published" && assignment.status === "draft") {
      await assignmentDomain.publishAssignment(actor, assignmentId);
    }
    return assignmentView(actor, assignmentId);
  }),
  delete: a.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await assignmentDomain.deleteAssignmentDraft(actor, input.assignmentId);
  }),
  matrix: a.matrix.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { assignment, course, isManager } = await loadAssignmentAccess(
      actor,
      input.assignmentId,
    );
    if (!isManager) throw new ForbiddenError("Only course staff can view the results matrix.");
    return courseDomain.buildSubmissionsMatrix(course.id, assignment.id);
  }),
};
