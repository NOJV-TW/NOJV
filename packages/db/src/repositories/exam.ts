import { prisma } from "../client";
import type { Prisma } from "../../generated/prisma/client";
import type { TransactionClient } from "../transaction";
import { courseMiniSelect, problemMiniSelect, problemTeacherMiniSelect } from "./selects";

type TxClient = TransactionClient;

const examListInclude = {
  _count: { select: { participations: { where: { type: "exam" } }, problems: true } },
  course: { select: courseMiniSelect },
} as const;

const examAcrossCoursesInclude = {
  ...examListInclude,
  problems: { select: { problemId: true } },
} as const;

export const examRepo = {
  findById(id: string) {
    return prisma.exam.findUnique({ where: { id } });
  },

  findByIdOrThrow(id: string, select?: Prisma.ExamSelect) {
    return prisma.exam.findUniqueOrThrow({
      ...(select ? { select } : {}),
      where: { id },
    });
  },

  findByIdWithCourse(id: string) {
    return prisma.exam.findUnique({
      where: { id },
      select: { course: { select: { id: true } }, courseId: true, id: true },
    });
  },

  listByCourseId(courseId: string) {
    return prisma.exam.findMany({
      omit: { plagiarismResults: true },
      include: examListInclude,
      orderBy: { startsAt: "desc" },
      where: {
        courseId,
        status: "published",
      },
    });
  },

  listByCourseIds(courseIds: string[]) {
    return prisma.exam.findMany({
      omit: { plagiarismResults: true },
      include: examAcrossCoursesInclude,
      orderBy: { startsAt: "desc" },
      where: {
        courseId: { in: courseIds },
        status: "published",
      },
    });
  },

  listForCourseOverview(courseId: string, includeDrafts: boolean, take: number) {
    return prisma.exam.findMany({
      select: {
        id: true,
        title: true,
        status: true,
        startsAt: true,
        endsAt: true,
        scoringMode: true,
        _count: {
          select: {
            problems: true,
            activeSessions: {
              where: {
                events: { some: { eventType: "enter" } },
                user: {
                  courseMemberships: { some: { courseId, role: "student", status: "active" } },
                },
              },
            },
          },
        },
      },
      orderBy: { startsAt: "desc" },
      where: {
        courseId,
        status: includeDrafts ? { in: ["draft", "published"] } : "published",
      },
      take: take * 3,
    });
  },

  listForCourse(courseId: string, includeDrafts: boolean, take: number) {
    return prisma.exam.findMany({
      include: examListInclude,
      orderBy: { startsAt: "desc" },
      where: {
        courseId,
        status: includeDrafts ? { in: ["draft", "published"] } : "published",
      },
      take,
    });
  },

  listPublishedWithProblemsByCourse(courseId: string) {
    return prisma.exam.findMany({
      where: { courseId, status: "published" },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        totalPoints: true,
        endsAt: true,
        title: true,
        startsAt: true,
        problems: {
          orderBy: { ordinal: "asc" },
          select: {
            points: true,
            problem: { select: problemMiniSelect },
          },
        },
      },
    });
  },

  listManagedForUser(userId: string, managedCourseIds: string[]) {
    const orClauses: Prisma.ExamWhereInput[] = [{ createdByUserId: userId }];
    if (managedCourseIds.length > 0) orClauses.push({ courseId: { in: managedCourseIds } });
    return prisma.exam.findMany({
      include: examListInclude,
      orderBy: { updatedAt: "desc" },
      where: { OR: orClauses },
    });
  },

  listAllForAdmin() {
    return prisma.exam.findMany({
      omit: { plagiarismResults: true },
      include: {
        ...examListInclude,
        createdBy: { select: { name: true, username: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  },

  groupUpcomingCountsByCourse(courseIds: string[], now: Date) {
    if (courseIds.length === 0)
      return Promise.resolve([] as { courseId: string; _count: { _all: number } }[]);
    return prisma.exam.groupBy({
      by: ["courseId"],
      where: {
        courseId: { in: courseIds },
        status: "published",
        endsAt: { gte: now },
      },
      _count: { _all: true },
    });
  },

  listNeedingTimers(input: { now: Date; afterId?: string; take: number }) {
    return prisma.exam.findMany({
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        scheduleRevision: true,
        timerFingerprint: true,
      },
      orderBy: { id: "asc" },
      take: input.take,
      where: {
        status: "published",
        ...(input.afterId ? { id: { gt: input.afterId } } : {}),
        OR: [{ endsAt: { gt: input.now } }, { activeSessions: { some: { endedAt: null } } }],
      },
    });
  },

  findDetailById(id: string) {
    return prisma.exam.findUnique({
      include: {
        _count: { select: { participations: { where: { type: "exam" } } } },
        course: { select: courseMiniSelect },
        problems: {
          include: {
            problem: { select: problemMiniSelect },
          },
          orderBy: { ordinal: "asc" },
        },
      },
      where: { id },
    });
  },

  findDetailForRegistrationPage(id: string) {
    return prisma.exam.findUnique({
      include: {
        _count: { select: { participations: { where: { type: "exam" } } } },
        course: { select: { id: true, title: true, archived: true } },
        problems: {
          include: {
            problem: { select: problemTeacherMiniSelect },
          },
          orderBy: { ordinal: "asc" },
        },
      },
      where: { id },
    });
  },

  findWorkspaceById(examId: string) {
    return prisma.exam.findUnique({
      include: {
        _count: { select: { participations: { where: { type: "exam" } } } },
        course: { select: courseMiniSelect },
        problems: {
          include: {
            problem: { select: problemMiniSelect },
          },
          orderBy: { ordinal: "asc" },
        },
      },
      where: { id: examId },
    });
  },

  findForScoreboard(examId: string) {
    return prisma.exam.findUnique({
      include: {
        problems: {
          include: { problem: { select: problemMiniSelect } },
          orderBy: { ordinal: "asc" },
        },
      },
      where: { id: examId },
    });
  },

  findInfoById(id: string) {
    return prisma.exam.findUniqueOrThrow({
      select: {
        endsAt: true,
        scoringMode: true,
        startsAt: true,
      },
      where: { id },
    });
  },

  count() {
    return prisma.exam.count();
  },

  copyPreviewByCourseId(courseId: string) {
    return prisma.exam.findMany({
      where: { courseId },
      select: {
        id: true,
        title: true,
        startsAt: true,
        dueAt: true,
        endsAt: true,
        _count: { select: { problems: true } },
      },
    });
  },

  update(id: string, data: Prisma.ExamUpdateInput) {
    return prisma.exam.update({
      data,
      where: { id },
    });
  },

  withTx(tx: TxClient) {
    return {
      findCourseId(id: string) {
        return tx.exam.findUnique({ where: { id }, select: { courseId: true } });
      },

      findById(id: string) {
        return tx.exam.findUnique({ where: { id } });
      },

      lockForShare(examId: string) {
        return tx.$queryRaw`SELECT id FROM "Exam" WHERE id = ${examId} FOR SHARE`;
      },

      lockForUpdate(examId: string) {
        return tx.$queryRaw`SELECT id FROM "Exam" WHERE id = ${examId} FOR UPDATE`;
      },

      async listByCourseIdAllWithProblems(courseId: string) {
        await tx.$queryRaw`SELECT id FROM "Exam" WHERE "courseId" = ${courseId} FOR UPDATE`;
        return tx.exam.findMany({
          where: { courseId },
          orderBy: { startsAt: "asc" },
          include: {
            problems: {
              select: { problemId: true, ordinal: true, points: true },
              orderBy: { ordinal: "asc" },
            },
          },
        });
      },

      create(data: Prisma.ExamUncheckedCreateInput) {
        return tx.exam.create({ data });
      },

      update(id: string, data: Prisma.ExamUncheckedUpdateInput) {
        return tx.exam.update({
          data,
          where: { id },
        });
      },

      delete(id: string) {
        return tx.exam.delete({ where: { id } });
      },
    };
  },
};

export const examProblemRepo = {
  findByExamId(examId: string) {
    return prisma.examProblem.findMany({
      where: { examId },
      include: { problem: { select: problemMiniSelect } },
      orderBy: { ordinal: "asc" },
    });
  },

  countByExamId(examId: string) {
    return prisma.examProblem.count({ where: { examId } });
  },

  exists(examId: string, problemId: string) {
    return prisma.examProblem
      .findFirst({ where: { examId, problemId }, select: { id: true } })
      .then((row) => row !== null);
  },

  listProblemLinks(examIds: string[]) {
    if (examIds.length === 0)
      return Promise.resolve([] as { examId: string; problemId: string }[]);
    return prisma.examProblem.findMany({
      where: { examId: { in: examIds } },
      select: { examId: true, problemId: true },
    });
  },

  hasEndedExamForUser(problemId: string, userId: string, now: Date) {
    return prisma.examProblem
      .findFirst({
        where: {
          problemId,
          exam: {
            status: "published",
            endsAt: { lt: now },
            participations: { some: { type: "exam", userId } },
          },
        },
        select: { id: true },
      })
      .then((row) => row !== null);
  },

  findActiveExamsForUser(problemId: string, userId: string, now: Date) {
    return prisma.examProblem.findMany({
      where: {
        problemId,
        exam: {
          status: "published",
          endsAt: { gt: now },
          startsAt: { lte: now },
          course: {
            memberships: { some: { userId, status: "active" } },
          },
        },
      },
      select: {
        exam: { select: { id: true, endsAt: true } },
      },
    });
  },

  withTx(tx: TxClient) {
    return {
      create(data: Prisma.ExamProblemUncheckedCreateInput) {
        return tx.examProblem.create({ data });
      },

      countByExamId(examId: string) {
        return tx.examProblem.count({ where: { examId } });
      },

      exists(examId: string, problemId: string) {
        return tx.examProblem
          .findFirst({ where: { examId, problemId }, select: { id: true } })
          .then((row) => row !== null);
      },

      deleteByExamId(examId: string) {
        return tx.examProblem.deleteMany({
          where: { examId },
        });
      },
    };
  },
};
