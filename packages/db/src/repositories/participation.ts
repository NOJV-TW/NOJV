import { prisma } from "../client";
import type { Prisma } from "../../generated/prisma/client";
import type { TransactionClient } from "../transaction";
import { userMiniSelect, userScoreboardSelect } from "./selects";

type TxClient = TransactionClient;

export class UnifiedParticipationVersionConflict extends Error {
  readonly participationId: string;
  readonly expectedVersion: number;

  constructor(participationId: string, expectedVersion: number) {
    super(
      `Participation ${participationId} version ${String(expectedVersion)} no longer current.`,
    );
    this.name = "UnifiedParticipationVersionConflict";
    this.participationId = participationId;
    this.expectedVersion = expectedVersion;
  }
}

export const participationRepo = {
  findById(id: string) {
    return prisma.participation.findUnique({ where: { id } });
  },

  async updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Prisma.ParticipationUpdateInput,
  ) {
    try {
      return await prisma.participation.update({
        data: { ...data, version: { increment: 1 } },
        where: { id, version: expectedVersion },
      });
    } catch (err) {
      if (err instanceof Error && (err as { code?: string }).code === "P2025") {
        throw new UnifiedParticipationVersionConflict(id, expectedVersion);
      }
      throw err;
    }
  },

  findContestParticipation(contestId: string, userId: string) {
    return prisma.participation.findUnique({
      where: { type_contestId_userId: { type: "contest", contestId, userId } },
    });
  },

  async findContestForScoring(contestId: string, userId: string) {
    const row = await prisma.participation.findUnique({
      where: { type_contestId_userId: { type: "contest", contestId, userId } },
      include: { contest: { include: { problems: { orderBy: { ordinal: "asc" } } } } },
    });
    if (!row?.contest) return null;
    return { ...row, contest: row.contest };
  },

  findContestScoreboardParticipants(contestId: string) {
    return prisma.participation.findMany({
      where: { type: "contest", contestId, status: { in: ["active", "submitted"] } },
      select: { userId: true, user: { select: userScoreboardSelect } },
    });
  },

  listContestParticipantUserIds(contestId: string) {
    return prisma.participation
      .findMany({ where: { type: "contest", contestId }, select: { userId: true } })
      .then((rows) => rows.map((r) => r.userId));
  },

  listContestParticipantsWithUser(contestId: string) {
    return prisma.participation.findMany({
      where: { type: "contest", contestId },
      include: { user: { select: userMiniSelect } },
      orderBy: [{ user: { username: "asc" } }],
    });
  },

  findExamParticipation(examId: string, userId: string) {
    return prisma.participation.findUnique({
      where: { type_examId_userId: { type: "exam", examId, userId } },
    });
  },

  async findExamForScoring(examId: string, userId: string) {
    const row = await prisma.participation.findUnique({
      where: { type_examId_userId: { type: "exam", examId, userId } },
      include: { exam: { include: { problems: { orderBy: { ordinal: "asc" } } } } },
    });
    if (!row?.exam) return null;
    return { ...row, exam: row.exam };
  },

  findExamScoreboardParticipants(examId: string) {
    return prisma.participation.findMany({
      where: { type: "exam", examId, status: { in: ["active", "submitted"] } },
      select: { userId: true, user: { select: userScoreboardSelect } },
    });
  },

  listExamParticipantsWithUser(examId: string) {
    return prisma.participation.findMany({
      where: { type: "exam", examId },
      include: { user: { select: userMiniSelect } },
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    });
  },

  listExamParticipantUserIds(examId: string) {
    return prisma.participation
      .findMany({ where: { type: "exam", examId }, select: { userId: true } })
      .then((rows) => rows.map((r) => r.userId));
  },

  async findVirtualById(id: string) {
    const row = await prisma.participation.findFirst({ where: { id, type: "virtual" } });
    if (!row?.endsAt || !row.startedAt) return null;
    return { ...row, startedAt: row.startedAt, endsAt: row.endsAt };
  },

  async findVirtual(contestId: string, userId: string) {
    const row = await prisma.participation.findUnique({
      where: { type_contestId_userId: { type: "virtual", contestId, userId } },
    });
    if (!row?.endsAt || !row.startedAt) return null;
    return { ...row, startedAt: row.startedAt, endsAt: row.endsAt };
  },

  async createVirtual(input: {
    contestId: string;
    userId: string;
    startedAt: Date;
    endsAt: Date;
  }) {
    const row = await prisma.participation.create({
      data: {
        type: "virtual",
        contestId: input.contestId,
        userId: input.userId,
        status: "active",
        startedAt: input.startedAt,
        endsAt: input.endsAt,
      },
    });
    return {
      ...row,
      startedAt: row.startedAt ?? input.startedAt,
      endsAt: row.endsAt ?? input.endsAt,
    };
  },

  withTx(tx: TxClient) {
    return {
      upsertContestActive(contestId: string, userId: string, startedAt: Date) {
        return tx.participation.upsert({
          where: { type_contestId_userId: { type: "contest", contestId, userId } },
          create: { type: "contest", contestId, userId, status: "active", startedAt },
          update: { status: "active" },
        });
      },

      upsertContestRegistered(contestId: string, userId: string) {
        return tx.participation.upsert({
          where: { type_contestId_userId: { type: "contest", contestId, userId } },
          create: { type: "contest", contestId, userId, status: "registered" },
          update: {},
        });
      },

      deleteContestRegistration(contestId: string, userId: string) {
        return tx.participation.deleteMany({
          where: { type: "contest", contestId, userId, status: "registered" },
        });
      },

      findContestParticipation(contestId: string, userId: string) {
        return tx.participation.findUnique({
          where: { type_contestId_userId: { type: "contest", contestId, userId } },
        });
      },

      findExamParticipation(examId: string, userId: string) {
        return tx.participation.findUnique({
          where: { type_examId_userId: { type: "exam", examId, userId } },
        });
      },

      async upsertExamActive(
        examId: string,
        userId: string,
        activateOnEntry: boolean,
        startedAt: Date,
      ) {
        await tx.$queryRaw`SELECT id FROM "Exam" WHERE id = ${examId} FOR UPDATE`;
        const exam = await tx.exam.findUniqueOrThrow({
          where: { id: examId },
          select: { gradingRevision: true },
        });
        return tx.participation.upsert({
          where: { type_examId_userId: { type: "exam", examId, userId } },
          create: {
            type: "exam",
            examId,
            userId,
            status: "active",
            startedAt,
            gradingRevision: exam.gradingRevision,
          },
          update: activateOnEntry ? { status: "active" } : {},
        });
      },

      markExamSubmitted(examId: string, userId: string, submittedAt: Date) {
        return tx.participation.updateMany({
          where: { type: "exam", examId, userId, status: "active" },
          data: { status: "submitted", submittedAt, version: { increment: 1 } },
        });
      },

      findExamIpPin(examId: string, userId: string) {
        return tx.participation.findUnique({
          select: { id: true, ipPin: true, ipGateExemptUntil: true },
          where: { type_examId_userId: { type: "exam", examId, userId } },
        });
      },

      async bindExamIpPinIfUnset(id: string, ip: string) {
        const { count } = await tx.participation.updateMany({
          where: { id, ipPin: null },
          data: { ipPin: ip },
        });
        return count === 1;
      },

      findExamIpPinById(id: string) {
        return tx.participation.findUnique({ select: { ipPin: true }, where: { id } });
      },

      async clearExamPinAndExempt(examId: string, userId: string, exemptUntil: Date) {
        const exam = await tx.exam.findUniqueOrThrow({
          where: { id: examId },
          select: { gradingRevision: true },
        });
        return tx.participation.upsert({
          where: { type_examId_userId: { type: "exam", examId, userId } },
          create: {
            type: "exam",
            examId,
            userId,
            status: "registered",
            gradingRevision: exam.gradingRevision,
            ipGateExemptUntil: exemptUntil,
          },
          update: { ipPin: null, ipGateExemptUntil: exemptUntil },
        });
      },
    };
  },
};
