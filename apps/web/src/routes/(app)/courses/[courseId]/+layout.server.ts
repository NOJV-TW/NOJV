import type { LayoutServerLoad, LayoutServerLoadEvent } from "./$types";
import { courseDomain, NotFoundError, ForbiddenError } from "@nojv/application";
import { isCourseManager, isCourseMember, requireAuth } from "#lib/server/auth.js";
import { handleLoad } from "#lib/server/shared/load-wrapper.js";

const { getCourseHeaderById, getVisibleCourseActivityCounts } = courseDomain;

export const load: LayoutServerLoad = handleLoad(async (event: LayoutServerLoadEvent) => {
  const actor = requireAuth(event);
  const course = await getCourseHeaderById(event.params.courseId, actor.userId);

  if (!course) {
    throw new NotFoundError("Course not found.");
  }

  const isManager = isCourseManager(actor, course);
  if (!isManager && !isCourseMember(actor, course)) {
    throw new ForbiddenError("You are not a member of this course.");
  }

  const counts = await getVisibleCourseActivityCounts(course.id, isManager);
  return {
    course: {
      id: course.id,
      title: course.title,
      academicYear: course.academicYear,
      semester: course.semester,
      studentCount: course._count.memberships,
      ownerDisplayName: course.owner.name,
      archived: course.archived,
    },
    isManager,
    counts: {
      assignments: counts.assessments,
      exams: counts.exams,
      members: course._count.memberships,
    },
  };
});
