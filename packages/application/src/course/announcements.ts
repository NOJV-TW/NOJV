import { DEFAULT_LOCALE } from "@nojv/core";

import * as announcementDomain from "../announcement";
import type { ActorContext } from "../shared/actor-context";
import { NotFoundError } from "../shared/errors";
import { assertCourseManager } from "../shared/permissions";

export interface CourseAnnouncementInput {
  title: string;
  content: string;
  pinned: boolean;
  expiresAt: Date | null;
}

type AnnouncementRow = NonNullable<
  Awaited<ReturnType<typeof announcementDomain.getAnnouncementById>>
>;

function toView(row: AnnouncementRow) {
  const localized = row.translations.find((t) => t.locale === DEFAULT_LOCALE) ??
    row.translations[0] ?? { title: "", content: "" };
  return {
    id: row.id,
    title: localized.title,
    content: localized.content,
    createdAt: row.createdAt.toISOString(),
    authorName: row.createdBy?.name ?? "NOJV",
    pinned: row.pinned,
    published: row.status === "published",
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

async function requireCourseAnnouncement(actor: ActorContext, courseId: string, id: string) {
  await assertCourseManager(actor, courseId);
  const existing = await announcementDomain.getAnnouncementById(id);
  if (existing?.courseId !== courseId) {
    throw new NotFoundError("Announcement not found in this course.");
  }
  return existing;
}

async function viewOf(id: string) {
  const row = await announcementDomain.getAnnouncementById(id);
  if (!row) throw new NotFoundError("Announcement not found in this course.");
  return toView(row);
}

export async function createCourseAnnouncement(
  actor: ActorContext,
  courseId: string,
  input: CourseAnnouncementInput,
) {
  await assertCourseManager(actor, courseId);
  const created = await announcementDomain.createAnnouncement({
    ...input,
    published: true,
    audience: "all",
    courseId,
    createdByUserId: actor.userId,
  });
  return viewOf(created.id);
}

export async function updateCourseAnnouncement(
  actor: ActorContext,
  courseId: string,
  id: string,
  patch: Partial<CourseAnnouncementInput>,
) {
  const existing = await requireCourseAnnouncement(actor, courseId, id);
  const current = toView(existing);
  await announcementDomain.updateAnnouncement(id, {
    title: patch.title ?? current.title,
    content: patch.content ?? current.content,
    pinned: patch.pinned ?? current.pinned,
    expiresAt: patch.expiresAt === undefined ? existing.expiresAt : patch.expiresAt,
    published: true,
    audience: "all",
  });
  return viewOf(id);
}

export async function toggleCourseAnnouncementPin(
  actor: ActorContext,
  courseId: string,
  id: string,
) {
  await requireCourseAnnouncement(actor, courseId, id);
  await announcementDomain.toggleAnnouncementPin(id);
}

export async function deleteCourseAnnouncement(
  actor: ActorContext,
  courseId: string,
  id: string,
) {
  await requireCourseAnnouncement(actor, courseId, id);
  await announcementDomain.deleteAnnouncement(id);
}
