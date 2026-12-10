import { error, redirect } from "@sveltejs/kit";
import {
  courseDomain,
  examDomain,
  ForbiddenError,
  NotFoundError,
  proctoringDomain,
} from "@nojv/application";

import type { LayoutServerLoad, LayoutServerLoadEvent } from "./$types";
import { m } from "#lib/paraglide/messages.js";
import { isCourseManager, isCourseMember, requireAuth } from "#lib/server/auth.js";
import { isExamEntryAttempt } from "#lib/server/exam-lock.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";
import { handleLoad } from "#lib/server/shared/load-wrapper.js";

const { getCourseHeaderById } = courseDomain;

export const load: LayoutServerLoad = handleLoad(async (event: LayoutServerLoadEvent) => {
  const actor = requireAuth(event);
  const { examId } = event.params;

  const exam = await examDomain.getExamById(examId);
  if (!exam) {
    throw new NotFoundError("Exam not found.");
  }

  const courseId = exam.courseId;

  const course = await getCourseHeaderById(courseId, actor.userId);
  if (!course) {
    throw new NotFoundError("Exam not found.");
  }

  const isManager = isCourseManager(actor, course);

  if (!isManager) {
    if (!isCourseMember(actor, course)) {
      throw new ForbiddenError("You are not a member of this course.");
    }
    const cachedGate = event.locals.examGate;
    const verdict =
      cachedGate?.entityId === examId
        ? cachedGate.verdict
        : await proctoringDomain.checkProctoringGate({
            entityKind: "exam",
            entityId: examId,
            userId: actor.userId,
            ip: getClientIp(event),
            recordIpViolation: isExamEntryAttempt(event, examId),
          });

    if (!verdict.ok) {
      switch (verdict.reason) {
        case "not_found":
        case "not_published":
          throw new NotFoundError("Exam not found.");
        case "not_enrolled":
          throw new ForbiddenError("You are not a member of this course.");
        case "course_archived":
          throw new ForbiddenError("This course has been archived.");
        case "ip_whitelist":
        case "ip_binding":
          if (event.isDataRequest) redirect(303, "/exam-access-denied");
          error(403, m.examShell_ipBlocked());
          break;
        case "not_started":
        case "ended":
          break;
      }
    }
  }

  return {
    exam: {
      id: exam.id,
      courseId,
      title: exam.title,
    },
    course: {
      id: course.id,
      title: course.title,
      archived: course.archived,
    },
    isManager,
  };
});
