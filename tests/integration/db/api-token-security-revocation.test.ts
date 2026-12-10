import { describe, expect, it } from "vitest";

import { createTestUser, testPrisma } from "../../fixtures/factories";

async function activeToken(userId: string) {
  return testPrisma.apiToken.create({
    data: {
      userId,
      name: "cli",
      prefix: `p_${userId}`,
      tokenHash: `h_${userId}`,
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
}

async function tokenStatus(id: string) {
  return (await testPrisma.apiToken.findUniqueOrThrow({ where: { id } })).status;
}

const passkey = (userId: string) =>
  testPrisma.passkey.create({
    data: {
      id: `pk_${userId}`,
      userId,
      publicKey: "key",
      credentialID: `cred_${userId}`,
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
    },
  });

const twoFactor = (userId: string) =>
  testPrisma.twoFactor.create({
    data: { id: `tf_${userId}`, userId, secret: "s1", backupCodes: "codes" },
  });

const credentialAccount = (userId: string) =>
  testPrisma.account.create({
    data: {
      id: `acc_${userId}`,
      userId,
      providerId: "credential",
      accountId: userId,
      password: "hash-1",
    },
  });

describe("CLI credentials are revoked by security remediation, not by routine changes", () => {
  it("keeps credentials when a factor or sign-in method is added, the backup codes change or the profile is edited", async () => {
    const user = await createTestUser();
    const token = await activeToken(user.id);

    await credentialAccount(user.id);
    await passkey(user.id);
    await twoFactor(user.id);
    await testPrisma.twoFactor.update({
      where: { id: `tf_${user.id}` },
      data: { backupCodes: "used" },
    });
    await testPrisma.user.update({ where: { id: user.id }, data: { name: "Renamed" } });

    expect(await tokenStatus(token.id)).toBe("active");
  });

  it("revokes active credentials and approved device requests on a password change", async () => {
    const user = await createTestUser();
    await credentialAccount(user.id);
    const token = await activeToken(user.id);
    const device = await testPrisma.deviceAuthorization.create({
      data: {
        deviceCodeHash: `d_${user.id}`,
        userCode: `U${user.id.slice(-7)}`,
        clientName: "cli/1.0.0",
        status: "approved",
        userId: user.id,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });

    await testPrisma.account.update({
      where: { id: `acc_${user.id}` },
      data: { password: "b" },
    });

    const revoked = await testPrisma.apiToken.findUniqueOrThrow({ where: { id: token.id } });
    expect(revoked.status).toBe("revoked");
    expect(revoked.revokedAt).not.toBeNull();
    expect(
      (await testPrisma.deviceAuthorization.findUniqueOrThrow({ where: { id: device.id } }))
        .status,
    ).toBe("denied");
  });

  it.each([
    [
      "removing a passkey",
      async (id: string) => {
        await passkey(id);
        return () => testPrisma.passkey.delete({ where: { id: `pk_${id}` } });
      },
    ],
    [
      "removing TOTP",
      async (id: string) => {
        await twoFactor(id);
        return () => testPrisma.twoFactor.delete({ where: { id: `tf_${id}` } });
      },
    ],
    [
      "resetting the TOTP secret",
      async (id: string) => {
        await twoFactor(id);
        return () =>
          testPrisma.twoFactor.update({ where: { id: `tf_${id}` }, data: { secret: "s2" } });
      },
    ],
    [
      "removing a sign-in method",
      async (id: string) => {
        await credentialAccount(id);
        return () => testPrisma.account.delete({ where: { id: `acc_${id}` } });
      },
    ],
    [
      "changing the email",
      async (id: string) => () =>
        testPrisma.user.update({ where: { id }, data: { email: `${id}-new@nojv.local` } }),
    ],
    [
      "disabling the account",
      async (id: string) => () =>
        testPrisma.user.update({ where: { id }, data: { disabled: true } }),
    ],
  ])("revokes on %s", async (_event, arrange) => {
    const user = await createTestUser();
    const act = await arrange(user.id);
    const token = await activeToken(user.id);

    await act();

    expect(await tokenStatus(token.id)).toBe("revoked");
  });
});
