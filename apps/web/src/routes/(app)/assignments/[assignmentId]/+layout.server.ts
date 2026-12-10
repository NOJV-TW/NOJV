import { assignmentDomain } from "@nojv/application";
import { extractLatePenalty } from "@nojv/core";
import type { LayoutServerLoad, LayoutServerLoadEvent } from "./$types";
import { requireAuth } from "#lib/server/auth.js";
import { handleLoad } from "#lib/server/shared/load-wrapper.js";

export const load: LayoutServerLoad = handleLoad(async (event: LayoutServerLoadEvent) => {
  const actor = requireAuth(event);
  const { assignmentId } = event.params;

  const { assignment, course, isManager } = await assignmentDomain.getAssignmentAccess(
    actor,
    assignmentId,
  );
  const courseId = assignment.course.id;

  return {
    assignment: {
      id: assignment.id,
      title: assignment.title,
      courseId,
      status: assignment.status,
      opensAt: assignment.opensAt.toISOString(),
      closesAt: assignment.closesAt.toISOString(),
      dueAt: assignment.dueAt?.toISOString() ?? null,
      latePenalty: extractLatePenalty(assignment.adjustmentRules),
      allowedLanguages: assignment.allowedLanguages,
      maxAttemptsPerDay: assignment.maxAttemptsPerDay,
      attemptResetMinuteOfDay: assignment.attemptResetMinuteOfDay,
    },
    course: {
      id: course.id,
      title: course.title,
      archived: course.archived,
    },
    isManager,
  };
});
