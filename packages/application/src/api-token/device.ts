import { createHash, randomBytes, randomInt } from "node:crypto";

import { deviceAuthorizationRepo } from "@nojv/db";

import { HttpError, NotFoundError, ValidationError } from "../shared/errors";
import { issueApiToken } from "./lifecycle";

export const DEVICE_CODE_TTL_SECONDS = 900;
export const DEVICE_POLL_INTERVAL_SECONDS = 5;
export const DEVICE_CREDENTIAL_DAYS = 30;
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const CLIENT_NAME_MAX = 80;

function hashDeviceCode(code: string): string {
  return createHash("sha256").update(code).digest("base64url");
}

function generateUserCode(): string {
  const chars = Array.from(
    { length: 8 },
    () => USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)],
  );
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

export function normalizeUserCode(input: string): string | null {
  const letters = input.toUpperCase().replace(/[^A-Z]/g, "");
  if (letters.length !== 8 || [...letters].some((c) => !USER_CODE_ALPHABET.includes(c)))
    return null;
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

function deviceError(code: string, message: string): HttpError {
  return new HttpError(message, 400, { code });
}

export async function startDeviceAuthorization(input: { clientName: string }) {
  const clientName = input.clientName.trim().slice(0, CLIENT_NAME_MAX) || "nojv CLI";
  const deviceCode = randomBytes(32).toString("base64url");
  const userCode = generateUserCode();
  await deviceAuthorizationRepo.create({
    clientName,
    deviceCodeHash: hashDeviceCode(deviceCode),
    expiresAt: new Date(Date.now() + DEVICE_CODE_TTL_SECONDS * 1000),
    userCode,
  });
  return {
    deviceCode,
    userCode,
    expiresIn: DEVICE_CODE_TTL_SECONDS,
    interval: DEVICE_POLL_INTERVAL_SECONDS,
  };
}

export async function pollDeviceAuthorization(input: { deviceCode: string }) {
  const row = await deviceAuthorizationRepo.findByDeviceCodeHash(
    hashDeviceCode(input.deviceCode),
  );
  if (!row) throw deviceError("invalid_grant", "Unknown device code.");
  if (row.expiresAt.getTime() <= Date.now()) {
    throw deviceError("expired_token", "The sign-in request expired. Start again.");
  }
  if (row.status === "denied")
    throw deviceError("access_denied", "The sign-in request was denied.");
  if (row.status === "consumed")
    throw deviceError("invalid_grant", "This device code was already used.");
  const tooSoon =
    row.lastPolledAt !== null &&
    Date.now() - row.lastPolledAt.getTime() < (DEVICE_POLL_INTERVAL_SECONDS - 1) * 1000;
  await deviceAuthorizationRepo.markPolled(row.id);
  if (row.status === "pending") {
    if (tooSoon) throw deviceError("slow_down", "Polling too fast.");
    throw deviceError("authorization_pending", "Waiting for approval in the browser.");
  }
  const claimed = await deviceAuthorizationRepo.transition(row.id, "approved", {
    status: "consumed",
  });
  if (claimed.count !== 1 || !row.userId) {
    throw deviceError("invalid_grant", "This device code was already used.");
  }
  const expiresAt = new Date(Date.now() + DEVICE_CREDENTIAL_DAYS * 24 * 60 * 60 * 1000);
  const issued = await issueApiToken({ expiresAt, name: row.clientName, userId: row.userId });
  return {
    accessToken: issued.token,
    tokenType: "Bearer" as const,
    expiresAt: expiresAt.toISOString(),
  };
}

async function requirePending(userCodeInput: string) {
  const userCode = normalizeUserCode(userCodeInput);
  if (!userCode)
    throw new ValidationError("That code is not valid.", { code: "invalid_user_code" });
  const row = await deviceAuthorizationRepo.findByUserCode(userCode);
  if (!row || row.status !== "pending" || row.expiresAt.getTime() <= Date.now()) {
    throw new NotFoundError("That code is unknown or expired.", { code: "invalid_user_code" });
  }
  return row;
}

export async function describeDeviceAuthorization(userCode: string) {
  const row = await requirePending(userCode);
  return {
    userCode: row.userCode,
    clientName: row.clientName,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function decideDeviceAuthorization(input: {
  userCode: string;
  userId: string;
  approve: boolean;
}): Promise<void> {
  const row = await requirePending(input.userCode);
  const result = await deviceAuthorizationRepo.transition(
    row.id,
    "pending",
    input.approve
      ? { status: "approved", userId: input.userId }
      : { status: "denied", userId: input.userId },
  );
  if (result.count !== 1) {
    throw new NotFoundError("That code is unknown or expired.", { code: "invalid_user_code" });
  }
}
