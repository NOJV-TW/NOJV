import { prisma } from "../client";
import type { Prisma, AnnouncementAudience } from "../../generated/prisma/client";
import type { TransactionClient } from "../transaction";

export const announcementRepo = {
  async listPublished(audiences: AnnouncementAudience[] | undefined, locale: string) {
    const now = new Date();
    const rows = await prisma.announcement.findMany({
      where: {
        status: "published",
        courseId: null,
        ...(audiences && audiences.length > 0 ? { audience: { in: audiences } } : {}),
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: [{ pinned: "desc" }, { publishedAt: "desc" }, { createdAt: "desc" }],
      include: {
        translations: { where: { locale } },
        createdBy: { select: { id: true, name: true } },
      },
    });
    const missing = rows.filter((row) => row.translations.length === 0).map((row) => row.id);
    if (missing.length === 0) return rows;
    const fallbacks = await prisma.announcementTranslation.findMany({
      where: { announcementId: { in: missing } },
      distinct: ["announcementId"],
      orderBy: [{ announcementId: "asc" }, { locale: "asc" }],
    });
    const fallbackById = new Map(fallbacks.map((row) => [row.announcementId, row]));
    return rows.map((row) => {
      const fallback = fallbackById.get(row.id);
      return row.translations.length === 0 && fallback
        ? { ...row, translations: [fallback] }
        : row;
    });
  },

  listRecentForCourse(
    courseId: string,
    take: number,
    audiences?: AnnouncementAudience[],
    cursor?: string,
  ) {
    const now = new Date();
    return prisma.announcement.findMany({
      where: {
        status: "published",
        courseId,
        ...(audiences && audiences.length > 0 ? { audience: { in: audiences } } : {}),
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: [
        { pinned: "desc" },
        { publishedAt: "desc" },
        { createdAt: "desc" },
        { id: "desc" },
      ],
      include: {
        translations: true,
        createdBy: { select: { id: true, name: true } },
      },
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
  },

  listAll() {
    return prisma.announcement.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        translations: true,
        createdBy: { select: { id: true, name: true } },
      },
    });
  },

  findById(id: string) {
    return prisma.announcement.findUnique({
      where: { id },
      include: { translations: true, createdBy: { select: { id: true, name: true } } },
    });
  },

  findPinnedStatus(id: string) {
    return prisma.announcement.findUnique({
      where: { id },
      select: { pinned: true },
    });
  },

  findStatus(id: string) {
    return prisma.announcement.findUnique({
      where: { id },
      select: { status: true },
    });
  },

  create(data: Prisma.AnnouncementCreateInput) {
    return prisma.announcement.create({ data });
  },

  update(id: string, data: Prisma.AnnouncementUpdateInput) {
    return prisma.announcement.update({
      where: { id },
      data,
    });
  },

  withTx(tx: TransactionClient) {
    return {
      async findByIdForUpdate(id: string) {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id
          FROM "Announcement"
          WHERE id = ${id}
          FOR UPDATE
        `;
        if (rows.length === 0) return null;
        return tx.announcement.findUnique({
          where: { id },
          include: { translations: true },
        });
      },
      findById(id: string) {
        return tx.announcement.findUnique({
          where: { id },
          include: { translations: true },
        });
      },
      create(data: Prisma.AnnouncementCreateInput) {
        return tx.announcement.create({ data });
      },
      update(id: string, data: Prisma.AnnouncementUpdateInput) {
        return tx.announcement.update({ where: { id }, data });
      },
      delete(id: string) {
        return tx.announcement.delete({ where: { id } });
      },
    };
  },
};
