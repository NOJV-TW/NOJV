import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

interface MockUser {
  disabled: boolean;
  email: string;
  emailVerified: boolean;
  id: string;
  name: string;
  platformRole: "admin" | "teacher" | "student";
  username: string | null;
}

const { state } = vi.hoisted(() => {
  const rows = new Map<string, Record<string, unknown>>();
  const users = new Map<string, MockUser>();
  const activeExamUsers = new Map<string, boolean>();
  let seq = 0;
  return {
    state: {
      rows,
      users,
      activeExamUsers,
      nextId: () => `tok_${(seq += 1)}`,
      reset() {
        rows.clear();
        users.clear();
        activeExamUsers.clear();
        seq = 0;
      },
    },
  };
});

function ownerOf(userId: string): MockUser {
  return (
    state.users.get(userId) ?? {
      disabled: false,
      email: "owner@example.com",
      emailVerified: true,
      id: userId,
      name: "Owner",
      platformRole: "student",
      username: "owner",
    }
  );
}

vi.mock("@nojv/db", () => ({
  apiTokenRepo: {
    create(data: Record<string, unknown>) {
      const id = state.nextId();
      const now = new Date();
      const row = {
        createdAt: now,
        expiresAt: data.expiresAt,
        id,
        lastUsedAt: null,
        lastUsedIp: null,
        name: data.name,
        prefix: data.prefix,
        revokedAt: null,
        revokedById: null,
        lastUsedClient: null,
        status: "active",
        tokenHash: data.tokenHash,
        updatedAt: now,
        userId: data.userId,
      };
      state.rows.set(id, row);
      return Promise.resolve(row);
    },
    findByIdForUser(id: string, userId: string) {
      const row = state.rows.get(id);
      return Promise.resolve(row && row.userId === userId ? row : null);
    },
    findByPrefix(prefix: string) {
      for (const row of state.rows.values()) {
        if (row.prefix === prefix) {
          return Promise.resolve({ ...row, user: ownerOf(row.userId as string) });
        }
      }
      return Promise.resolve(null);
    },
    listForUser(userId: string) {
      return Promise.resolve([...state.rows.values()].filter((row) => row.userId === userId));
    },
    updateForUser(id: string, userId: string, data: Record<string, unknown>) {
      const row = state.rows.get(id);
      const matched = Boolean(row && row.userId === userId);
      if (row && matched) Object.assign(row, data);
      return Promise.resolve({ count: matched ? 1 : 0 });
    },
    markUsed(id: string, ip: string) {
      const row = state.rows.get(id);
      if (row) {
        row.lastUsedAt = new Date();
        row.lastUsedIp = ip;
      }
      return Promise.resolve(row);
    },
  },
  examSessionRepo: {
    findActiveForUser(userId: string) {
      return Promise.resolve(
        state.activeExamUsers.has(userId)
          ? {
              exam: { pageLockEnabled: state.activeExamUsers.get(userId) },
              examId: "exam_1",
              id: "sess_1",
              userId,
            }
          : null,
      );
    },
  },
}));

import { createApiToken, revokeApiToken, verifyApiToken } from "@nojv/application";

function setUser(userId: string, overrides: Partial<MockUser> = {}): void {
  state.users.set(userId, { ...ownerOf(userId), id: userId, ...overrides });
}

function create(opts: { userId?: string } = {}) {
  return createApiToken({
    expiresInDays: 30,
    name: "CI token",
    userId: opts.userId ?? "usr_1",
  });
}

function verify(token: string, ip = "203.0.113.7") {
  return verifyApiToken({ ip, token });
}

async function catchError(
  promise: Promise<unknown>,
): Promise<{ status?: number; message: string; code?: unknown }> {
  let rejected = false;
  let settled: unknown;
  await promise.then(
    (value) => {
      settled = value;
    },
    (err) => {
      rejected = true;
      settled = err;
    },
  );
  if (!rejected) throw new Error("Expected the promise to reject, but it resolved.");
  const err = settled as { status?: unknown; message?: unknown; code?: unknown };
  return {
    code: err?.code,
    message: typeof err?.message === "string" ? err.message : String(settled),
    ...(typeof err?.status === "number" ? { status: err.status } : {}),
  };
}

beforeEach(() => {
  state.reset();
});

describe("API token lifecycle and verification", () => {
  it("creates a token, persists only a hash, and verifies the plaintext round-trip", async () => {
    setUser("usr_1", { platformRole: "student" });
    const created = await create();

    expect(created.token).toMatch(/^nojv_live_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

    const stored = [...state.rows.values()][0]!;
    expect(stored.tokenHash).not.toBe(created.token);
    expect(created.token).not.toContain(stored.tokenHash as string);
    expect(Object.keys(created.item)).not.toContain("tokenHash");
    expect(JSON.stringify(created.item)).not.toContain(created.token);
    expect(stored.tokenHash).toBe(
      createHash("sha256").update(created.token).digest("base64url"),
    );

    const verified = await verify(created.token);
    expect(verified.actor.userId).toBe("usr_1");
  });

  it("rejects a malformed token", async () => {
    const err = await catchError(verify("not-a-token"));
    expect(err.status).toBe(401);
  });

  it("rejects a well-formed token with an unknown prefix", async () => {
    const err = await catchError(verify(`nojv_live_${"a".repeat(11)}.${"b".repeat(43)}`));
    expect(err.status).toBe(401);
  });

  it("rejects a tampered secret reusing a valid prefix (hash mismatch)", async () => {
    setUser("usr_1");
    const created = await create();
    const prefix = created.token.slice("nojv_live_".length).split(".")[0];
    const forged = `nojv_live_${prefix}.${"A".repeat(43)}`;

    expect(forged).not.toBe(created.token);
    const err = await catchError(verify(forged));
    expect(err.status).toBe(401);
  });

  it("rejects a revoked token immediately", async () => {
    setUser("usr_1");
    const created = await create();
    await revokeApiToken({ id: created.item.id, revokedById: "usr_1", userId: "usr_1" });

    const err = await catchError(verify(created.token));
    expect(err.status).toBe(401);
    expect(err.message).toMatch(/revoked/i);
  });

  it("rejects an expired token", async () => {
    setUser("usr_1");
    const created = await create();
    const row = [...state.rows.values()][0]!;
    row.expiresAt = new Date(Date.now() - 1000);

    const err = await catchError(verify(created.token));
    expect(err.status).toBe(401);
    expect(err.message).toMatch(/expired/i);
  });

  it("re-checks owner disablement after token issuance and allows re-enabled users", async () => {
    setUser("usr_1");
    const created = await create();
    expect((await verify(created.token)).actor.userId).toBe("usr_1");

    setUser("usr_1", { disabled: true });
    const err = await catchError(verify(created.token));
    expect(err.status).toBe(401);
    expect(err.message).toMatch(/owner is disabled/i);

    setUser("usr_1", { disabled: false });
    expect((await verify(created.token)).actor.userId).toBe("usr_1");
  });

  it("rejects token auth while the owner has an active exam session", async () => {
    setUser("usr_1");
    const created = await create();

    state.activeExamUsers.set("usr_1", true);
    const err = await catchError(verify(created.token));
    expect(err.status).toBe(403);
    expect(err.message).toMatch(/exam/i);
    expect(err.code).toBe("exam_cli_forbidden");

    state.activeExamUsers.delete("usr_1");
    const verified = await verify(created.token);
    expect(verified.actor.userId).toBe("usr_1");
  });

  it("allows token auth during an unlocked exam session", async () => {
    setUser("usr_1");
    const created = await create();

    state.activeExamUsers.set("usr_1", false);
    const verified = await verify(created.token);
    expect(verified.actor.userId).toBe("usr_1");
  });

  it("acts for an admin owner as a teacher, never as an admin", async () => {
    setUser("usr_admin", { platformRole: "admin" });
    const created = await create({ userId: "usr_admin" });

    const verified = await verify(created.token);
    expect(verified.actor.platformRole).toBe("teacher");
  });
});
