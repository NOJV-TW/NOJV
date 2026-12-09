import { courseDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";
import { loadCourseAccess } from "#lib/server/course-access.js";

import { api } from "../procedure";

const ANNOUNCEMENT_LIMIT = 20;

export const courses = {
  list: api.courses.list.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    const { enrolled, managing } = await courseDomain.listForUserWithCards(actor.userId);
    return { items: [...managing, ...enrolled], nextCursor: null };
  }),
  get: api.courses.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { course, isManager } = await loadCourseAccess(actor, input.courseId);
    const announcements = await courseDomain.listRecentAnnouncementsForCourse(
      course.id,
      ANNOUNCEMENT_LIMIT,
      actor,
    );
    return {
      id: course.id,
      title: course.title,
      academicYear: course.academicYear,
      semester: course.semester,
      archived: course.archived,
      ownerDisplayName: course.owner.name,
      studentCount: course._count.memberships,
      isManager,
      announcements,
    };
  }),
};
