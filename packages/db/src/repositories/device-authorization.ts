import { prisma } from "../client";
import type { Prisma } from "../../generated/prisma/client";

export const deviceAuthorizationRepo = {
  create(data: Prisma.DeviceAuthorizationUncheckedCreateInput) {
    return prisma.deviceAuthorization.create({ data });
  },

  findByDeviceCodeHash(deviceCodeHash: string) {
    return prisma.deviceAuthorization.findUnique({ where: { deviceCodeHash } });
  },

  findByUserCode(userCode: string) {
    return prisma.deviceAuthorization.findUnique({ where: { userCode } });
  },

  markPolled(id: string) {
    return prisma.deviceAuthorization.update({
      where: { id },
      data: { lastPolledAt: new Date() },
    });
  },

  transition(
    id: string,
    from: "pending" | "approved",
    data: Prisma.DeviceAuthorizationUncheckedUpdateManyInput,
  ) {
    return prisma.deviceAuthorization.updateMany({ where: { id, status: from }, data });
  },

  deleteExpired(before: Date) {
    return prisma.deviceAuthorization.deleteMany({ where: { expiresAt: { lt: before } } });
  },
};
