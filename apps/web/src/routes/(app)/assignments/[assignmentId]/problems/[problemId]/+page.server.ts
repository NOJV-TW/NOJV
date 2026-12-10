import { error, redirect } from "@sveltejs/kit";

import type { PageServerLoad, PageServerLoadEvent } from "./$types";
import { assignmentDomain, submissionDomain } from "@nojv/application";
import { DEFAULT_ATTEMPT_RESET_MINUTE } from "@nojv/core";
import { requireAuth } from "#lib/server/auth.js";
import { handleLoad } from "#lib/server/shared/load-wrapper.js";
import { loadProblemSolveData } from "#lib/server/problem-solve.js";

export const load: PageServerLoad = handleLoad(async (event: PageServerLoadEvent) => {
  event.depends("submission:data");
  const actor = requireAuth(event);
  const parent = await event.parent();
  const { assignment, isManager, course } = parent;
  const { problemId } = event.params;

  if (!isManager && course.archived) {
    error(403, "This course is archived.");
  }

  if (!isManager) {
    const now = new Date();
    const opens = new Date(assignment.opensAt);
    const closes = new Date(assignment.closesAt);
    if (now < opens) {
      error(404, "Problem not available.");
    }
    if (now > closes) {
      redirect(302, `/problems/${problemId}?ended=assignment`);
    }
  }

  const problemInScope = await assignmentDomain.isProblemInAssignment(assignment.id, problemId);
  if (!problemInScope) {
    error(404, "Problem not found in this assignment.");
  }

  const [solveProps, siblingProblems] = await Promise.all([
    loadProblemSolveData(problemId, actor, {
      kind: "assignment",
      assignmentId: assignment.id,
      courseId: assignment.courseId,
      allowedLanguages: assignment.allowedLanguages,
      backLink: {
        href: `/assignments/${assignment.id}`,
        type: "assignment",
      },
    }),
    assignmentDomain.listAssignmentProblemSiblings({
      assignmentId: assignment.id,
      activeProblemId: problemId,
      actorUserId: actor.userId,
    }),
  ]);

  const resetMinuteOfDay = assignment.attemptResetMinuteOfDay ?? DEFAULT_ATTEMPT_RESET_MINUTE;
  const dailyAttempts = isManager
    ? null
    : {
        used: await submissionDomain.countAssignmentProblemAttemptsInWindow(
          actor.userId,
          assignment.id,
          problemId,
          resetMinuteOfDay,
        ),
        max: assignment.maxAttemptsPerDay,
        resetMinuteOfDay,
      };

  return { solveProps, siblingProblems, dailyAttempts };
});
