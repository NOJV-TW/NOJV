import type { LayoutServerLoad, LayoutServerLoadEvent } from "./$types";
import { courseDomain } from "@nojv/application";
import { requireAuth } from "#lib/server/auth.js";
import { loadCourseAccess } from "#lib/server/course-access.js";
import { handleLoad } from "#lib/server/shared/load-wrapper.js";

const { getVisibleCourseActivityCounts } = courseDomain;

export const load: LayoutServerLoad = handleLoad(async (event: LayoutServerLoadEvent) => {
  const actor = requireAuth(event);
  const { course, isManager } = await loadCourseAccess(actor, event.params.courseId);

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
