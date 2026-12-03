import { prisma } from "../client";
import type { Prisma, PlatformRole } from "../../generated/prisma/client";
import type { TransactionClient } from "../transaction";
import { userPublicSelect } from "./selects";

type TxClient = TransactionClient;

function activityCounts(managedCourseIds: string[]) {
  const where = {
    OR: [
      { status: "published" as const },
      { status: "draft" as const, courseId: { in: managedCourseIds } },
    ],
  };
  return { assessments: { where }, exams: { where } };
}

export const courseRepo = {
  findById(id: string) {
    return prisma.course.findUnique({ where: { id } });
  },

  listCopySources(userId: string, isAdmin: boolean) {
    return prisma.course.findMany({
      where: isAdmin
        ? {}
        : {
            memberships: {
              some: { userId, status: "active", role: { in: ["teacher", "ta"] } },
            },
          },
      select: { id: true, title: true, academicYear: true, semester: true },
      orderBy: [
        { academicYear: "desc" },
        { semester: "desc" },
        { title: "asc" },
        { id: "asc" },
      ],
    });
  },

  listCards(userId?: string) {
    return prisma.course.findMany({
      include: {
        _count: {
          select: {
            assessments: { where: { status: "published" } },
            memberships: { where: { status: "active" } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      ...(userId
        ? {
            where: {
              memberships: {
                some: { userId, status: "active" },
              },
            },
          }
        : {}),
    });
  },

  listAllForAdmin() {
    return prisma.course.findMany({
      include: {
        owner: { select: { name: true, username: true } },
        _count: {
          select: {
            assessments: true,
            exams: true,
            memberships: { where: { status: "active" } },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    });
  },

  findByIdWithUserMembership(id: string, userId: string) {
    return prisma.course.findUnique({
      where: { id },
      include: {
        memberships: {
          where: { userId, status: "active" },
          take: 1,
        },
      },
    });
  },

  findByIdWithHeader(id: string, userId: string) {
    return prisma.course.findUnique({
      where: { id },
      include: {
        owner: { select: { name: true } },
        memberships: {
          where: { userId, status: "active" },
          take: 1,
        },
        _count: {
          select: {
            memberships: { where: { role: "student", status: "active" } },
          },
        },
      },
    });
  },

  async countVisibleActivities(courseId: string, includeDrafts: boolean) {
    const course = await prisma.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { _count: { select: activityCounts(includeDrafts ? [courseId] : []) } },
    });
    return course._count;
  },

  findManyForCards(courseIds: string[], managedCourseIds: string[]) {
    if (courseIds.length === 0) return Promise.resolve([]);
    return prisma.course.findMany({
      where: { id: { in: courseIds } },
      orderBy: { createdAt: "desc" },
      include: {
        owner: { select: { name: true } },
        _count: {
          select: {
            memberships: { where: { role: "student", status: "active" } },
            ...activityCounts(managedCourseIds),
          },
        },
      },
    });
  },

  count() {
    return prisma.course.count();
  },

  withTx(tx: TxClient) {
    return {
      lockForUpdate(courseId: string) {
        return tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId} FOR UPDATE`;
      },

      lockForShare(courseId: string) {
        return tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId} FOR SHARE`;
      },

      findById(id: string) {
        return tx.course.findUnique({ where: { id } });
      },

      findArchivedById(id: string) {
        return tx.course.findUnique({ select: { archived: true }, where: { id } });
      },

      create(data: Prisma.CourseUncheckedCreateInput) {
        return tx.course.create({ data });
      },

      update(id: string, data: Prisma.CourseUncheckedUpdateInput) {
        return tx.course.update({ where: { id }, data });
      },

      delete(id: string) {
        return tx.course.delete({ where: { id } });
      },
    };
  },
};

export const courseMembershipRepo = {
  async hasActiveStaffMembership(userId: string): Promise<boolean> {
    const count = await prisma.courseMembership.count({
      where: {
        userId,
        status: "active",
        role: { in: ["teacher", "ta"] },
        course: { archived: false },
      },
    });
    return count > 0;
  },

  countStudents(courseIds: string[]) {
    return prisma.courseMembership.count({
      where: {
        courseId: { in: courseIds },
        role: "student",
        status: "active",
      },
    });
  },

  async countStudentsByCourse(courseIds: string[]): Promise<Map<string, number>> {
    if (courseIds.length === 0) return new Map();
    const rows = await prisma.courseMembership.groupBy({
      by: ["courseId"],
      where: {
        courseId: { in: courseIds },
        role: "student",
        status: "active",
      },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.courseId, r._count._all]));
  },

  countActiveAssessments(courseIds: string[], now: Date) {
    return prisma.assessment.count({
      where: {
        courseId: { in: courseIds },
        status: "published",
        opensAt: { lte: now },
        closesAt: { gte: now },
      },
    });
  },

  findStudents(courseId: string) {
    return prisma.courseMembership.findMany({
      where: { courseId, role: "student", status: "active" },
      select: {
        id: true,
        userId: true,
        pendingUsername: true,
        user: { select: userPublicSelect },
      },
      orderBy: { user: { username: "asc" } },
    });
  },

  listActiveStudentUserIds(courseId: string) {
    return prisma.courseMembership
      .findMany({
        where: { courseId, role: "student", status: "active", userId: { not: null } },
        select: { userId: true },
      })
      .then((rows) => rows.flatMap((r) => (r.userId === null ? [] : [r.userId])));
  },

  listActiveMemberUserIds(courseId: string) {
    return prisma.courseMembership
      .findMany({
        where: { courseId, status: "active", userId: { not: null } },
        select: { userId: true },
      })
      .then((rows) => rows.flatMap((r) => (r.userId === null ? [] : [r.userId])));
  },

  listActiveForUser(userId: string) {
    return prisma.courseMembership.findMany({
      where: { userId, status: "active" },
      select: { courseId: true, role: true, status: true },
    });
  },

  findByComposite(courseId: string, userId: string) {
    return prisma.courseMembership.findUnique({
      where: { courseId_userId: { courseId, userId } },
    });
  },

  withTx(tx: TxClient) {
    return {
      findByComposite(courseId: string, userId: string) {
        return tx.courseMembership.findUnique({
          where: { courseId_userId: { courseId, userId } },
        });
      },

      async listActiveMemberUserIds(courseId: string, platformRoles?: readonly PlatformRole[]) {
        const rows = await tx.courseMembership.findMany({
          where: {
            courseId,
            status: "active",
            userId: { not: null },
            ...(platformRoles ? { user: { platformRole: { in: [...platformRoles] } } } : {}),
          },
          select: { userId: true },
        });
        return rows.flatMap((row) => (row.userId === null ? [] : [row.userId]));
      },

      create(data: Prisma.CourseMembershipUncheckedCreateInput) {
        return tx.courseMembership.create({ data });
      },

      updateById(id: string, data: Prisma.CourseMembershipUncheckedUpdateInput) {
        return tx.courseMembership.update({ where: { id }, data });
      },

      findElevatedMembership(userId: string) {
        return tx.courseMembership.findFirst({
          where: { userId, role: { in: ["teacher", "ta"] } },
          select: { id: true },
        });
      },

      upsert(
        courseId: string,
        userId: string,
        createData: Prisma.CourseMembershipUncheckedCreateInput,
        updateData: Prisma.CourseMembershipUncheckedUpdateInput,
      ) {
        return tx.courseMembership.upsert({
          create: createData,
          update: updateData,
          where: { courseId_userId: { courseId, userId } },
        });
      },
    };
  },
};
