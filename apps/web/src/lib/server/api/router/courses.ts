import { courseDomain, ForbiddenError, NotFoundError } from "@nojv/application";
import { buildGradebookCsv } from "@nojv/core";

import { requireApiAuth, type ActorContext } from "#lib/server/auth.js";
import { loadCourseAccess } from "#lib/server/course-access.js";
import { listCourseMemberViews } from "#lib/server/course-members.js";
import { taipeiWallDate } from "#lib/utils/taipei-time.js";

import { api } from "../procedure";

const c = api.courses;
const ANNOUNCEMENT_LIMIT = 20;

function courseRecord(course: {
  id: string;
  title: string;
  description: string;
  academicYear: number | null;
  semester: number | null;
  archived: boolean;
}) {
  return {
    id: course.id,
    title: course.title,
    description: course.description,
    academicYear: course.academicYear,
    semester: course.semester,
    archived: course.archived,
  };
}

async function loadManagedCourse(actor: ActorContext, courseId: string) {
  const access = await loadCourseAccess(actor, courseId);
  if (!access.isManager) throw new ForbiddenError("Only course staff can do this.");
  return access;
}

async function requireCourseRecord(actor: ActorContext, courseId: string) {
  const course = await courseDomain.findCourseWithMembership(courseId, actor.userId);
  if (!course) throw new NotFoundError("Course not found.");
  return course;
}

async function memberView(
  actor: ActorContext,
  course: { id: string; archived: boolean },
  membershipId: string,
) {
  const { members } = await listCourseMemberViews(actor, course, true);
  const member = members.find((row) => row.membershipId === membershipId);
  if (!member) throw new NotFoundError("Course member not found.");
  return member;
}

async function gradebookFor(actor: ActorContext, courseId: string) {
  const { course, isManager } = await loadCourseAccess(actor, courseId);
  const gradebook = await courseDomain.buildCourseGradebook(
    course.id,
    isManager ? { role: "staff" } : { role: "student", userId: actor.userId },
  );
  return { course, gradebook };
}

export const courses = {
  list: c.list.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    const { enrolled, managing } = await courseDomain.listForUserWithCards(actor.userId);
    return { items: [...managing, ...enrolled], nextCursor: null };
  }),
  get: c.get.handler(async ({ context, input }) => {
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
  create: c.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { course } = await courseDomain.createCourseRecord(actor, input);
    return { headers: { location: `/api/courses/${course.id}` }, body: courseRecord(course) };
  }),
  update: c.update.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { courseId, ...patch } = input;
    await loadManagedCourse(actor, courseId);
    return courseRecord(await courseDomain.patchCourse(actor, courseId, patch));
  }),
  delete: c.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await courseDomain.deleteCourse(actor, input.courseId);
  }),
  rollover: c.rollover.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const preview = await courseDomain.getCopyCoursePreview(actor, input.courseId);
    const first = preview.activities[0];
    return {
      ...preview,
      sourceStart: taipeiWallDate(first ? new Date(first.start) : new Date())
        .toISOString()
        .slice(0, 10),
    };
  }),
  copy: c.copy.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { courseId, ...rollover } = input;
    const { newCourseId } = await courseDomain.copyCourse(actor, courseId, rollover);
    const created = await requireCourseRecord(actor, newCourseId);
    return {
      headers: { location: `/api/courses/${newCourseId}` },
      body: courseRecord(created),
    };
  }),
  announcements: c.announcements.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { course } = await loadCourseAccess(actor, input.courseId);
    const limit = input.limit ?? 50;
    const rows = await courseDomain.listRecentAnnouncementsForCourse(
      course.id,
      limit + 1,
      actor,
      input.cursor,
    );
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
  }),
  createAnnouncement: c.createAnnouncement.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { courseId, expiresAt, ...fields } = input;
    const announcement = await courseDomain.createCourseAnnouncement(actor, courseId, {
      ...fields,
      expiresAt: expiresAt ? new Date(expiresAt) : null,
    });
    return {
      headers: { location: `/api/courses/${courseId}/announcements/${announcement.id}` },
      body: announcement,
    };
  }),
  updateAnnouncement: c.updateAnnouncement.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { courseId, announcementId, expiresAt, title, content, pinned } = input;
    return courseDomain.updateCourseAnnouncement(actor, courseId, announcementId, {
      ...(title !== undefined ? { title } : {}),
      ...(content !== undefined ? { content } : {}),
      ...(pinned !== undefined ? { pinned } : {}),
      ...(expiresAt !== undefined ? { expiresAt: expiresAt ? new Date(expiresAt) : null } : {}),
    });
  }),
  deleteAnnouncement: c.deleteAnnouncement.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await courseDomain.deleteCourseAnnouncement(actor, input.courseId, input.announcementId);
  }),
  members: c.members.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { course, isManager } = await loadCourseAccess(actor, input.courseId);
    const { members } = await listCourseMemberViews(actor, course, isManager);
    return {
      items: members,
      nextCursor: null,
    };
  }),
  addMembers: c.addMembers.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return courseDomain.bulkAddByHandle(actor, input.courseId, {
      handles: input.usernames,
      role: input.role,
    });
  }),
  updateMember: c.updateMember.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { course } = await loadManagedCourse(actor, input.courseId);
    await courseDomain.updateMember(actor, course.id, input.membershipId, {
      role: input.role,
      username: input.username,
    });
    return memberView(actor, course, input.membershipId);
  }),
  removeMember: c.removeMember.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await courseDomain.removeMember(actor, input.courseId, input.membershipId);
  }),
  analytics: c.analytics.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { course } = await loadManagedCourse(actor, input.courseId);
    return courseDomain.getCourseAnalytics(course.id);
  }),
  problems: c.problems.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const library = await courseDomain.getCourseProblemLibrary(actor, input.courseId);
    return { items: library.problems, nextCursor: null };
  }),
  addProblems: c.addProblems.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return courseDomain.addCourseProblems(actor, input.courseId, input.problemIds);
  }),
  removeProblem: c.removeProblem.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await courseDomain.removeCourseProblem(actor, input.courseId, input.problemId);
  }),
  grades: c.grades.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return (await gradebookFor(actor, input.courseId)).gradebook;
  }),
  gradesCsv: c.gradesCsv.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { course, gradebook } = await gradebookFor(actor, input.courseId);
    return new File([buildGradebookCsv(gradebook)], `course-${course.id}-grades.csv`, {
      type: "text/csv",
    });
  }),
};
