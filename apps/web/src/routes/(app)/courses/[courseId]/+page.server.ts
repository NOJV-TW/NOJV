import { localDateTimeToIso } from "#lib/utils/datetime-form.js";
import { fail } from "@sveltejs/kit";
import { courseDomain } from "@nojv/application";

import type { Actions, PageServerLoad, PageServerLoadEvent } from "./$types";
import { requireAuth } from "#lib/server/auth.js";
import { readCheckbox, readString } from "#lib/server/shared/form-utils.js";
import { handleLoad } from "#lib/server/shared/load-wrapper.js";
import { withAction } from "#lib/server/shared/action-handlers.js";

const {
  listRecentAnnouncementsForCourse,
  listAssignmentOverviewForCourse,
  listExamOverviewForCourse,
  createCourseAnnouncement,
  updateCourseAnnouncement,
  toggleCourseAnnouncementPin,
  deleteCourseAnnouncement,
} = courseDomain;

const ANNOUNCEMENT_LIMIT = 5;
const ASSESSMENT_LIMIT = 3;

export const load: PageServerLoad = handleLoad(async (event: PageServerLoadEvent) => {
  const actor = requireAuth(event);
  const parent = await event.parent();
  const { course, isManager, counts } = parent;
  const now = new Date();

  const [announcements, assignments, exams] = await Promise.all([
    listRecentAnnouncementsForCourse(course.id, ANNOUNCEMENT_LIMIT, actor),
    listAssignmentOverviewForCourse(course.id, {
      limit: ASSESSMENT_LIMIT,
      isManager,
      forUserId: actor.userId,
      now,
    }),
    listExamOverviewForCourse(course.id, {
      limit: ASSESSMENT_LIMIT,
      isManager,
      forUserId: actor.userId,
      now,
    }),
  ]);

  const totalStudents = counts.members;
  const examsWithClassTotals = exams.map((exam) => ({
    ...exam,
    totalStudents,
  }));

  return {
    announcements,
    assignments,
    exams: examsWithClassTotals,
    totalStudents,
    canEdit: isManager && !course.archived,
  };
});

function readExpiresAt(formData: FormData): Date | null {
  const raw = formData.get("expiresAt");
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const iso = localDateTimeToIso(raw);
  return iso ? new Date(iso) : null;
}

function readAnnouncement(formData: FormData) {
  const title = readString(formData, "title");
  const content = readString(formData, "content");
  if (!title || !content) return null;
  return {
    title,
    content,
    pinned: readCheckbox(formData, "pinned"),
    expiresAt: readExpiresAt(formData),
  };
}

export const actions = {
  createAnnouncement: withAction(async (event) => {
    const actor = requireAuth(event);
    const announcement = readAnnouncement(await event.request.formData());
    if (!announcement) {
      return fail(400, { error: "Title and content are required." });
    }
    await createCourseAnnouncement(actor, event.params.courseId, announcement);
    return { success: true };
  }),

  updateAnnouncement: withAction(async (event) => {
    const actor = requireAuth(event);
    const formData = await event.request.formData();
    const id = readString(formData, "id");
    const announcement = readAnnouncement(formData);
    if (!id || !announcement) {
      return fail(400, { error: "ID, title, and content are required." });
    }
    await updateCourseAnnouncement(actor, event.params.courseId, id, announcement);
    return { success: true };
  }),

  togglePinAnnouncement: withAction(async (event) => {
    const actor = requireAuth(event);
    const id = readString(await event.request.formData(), "id");
    if (!id) return fail(400, { error: "ID is required." });
    await toggleCourseAnnouncementPin(actor, event.params.courseId, id);
    return { success: true };
  }),

  deleteAnnouncement: withAction(async (event) => {
    const actor = requireAuth(event);
    const id = readString(await event.request.formData(), "id");
    if (!id) return fail(400, { error: "ID is required." });
    await deleteCourseAnnouncement(actor, event.params.courseId, id);
    return { success: true };
  }),
} satisfies Actions;
