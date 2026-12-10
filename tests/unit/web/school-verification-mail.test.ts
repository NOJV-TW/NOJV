import { beforeEach, describe, expect, it, vi } from "vitest";

const { initiateSchoolVerification, sendEmail, loggerError, consumeSchoolVerify } = vi.hoisted(
  () => ({
    initiateSchoolVerification: vi.fn(),
    sendEmail: vi.fn(),
    loggerError: vi.fn(),
    consumeSchoolVerify: vi.fn(),
  }),
);

vi.mock("@nojv/application", () => ({
  userDomain: { initiateSchoolVerification },
}));

vi.mock("@nojv/mailer", () => ({
  getAppBaseUrl: () => "https://app.nojv.test",
  getMailer: () => ({ sendEmail }),
  renderEmail: (content: unknown) => JSON.stringify(content),
}));

vi.mock("#lib/server/logger.js", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: loggerError,
  }),
}));

vi.mock("#lib/server/shared/rate-limiter.js", () => ({
  consumeFormRateLimitInternal: vi.fn().mockResolvedValue(null),
  schoolVerifySendRateLimiter: { consume: consumeSchoolVerify },
}));

import type { RequestEvent } from "@sveltejs/kit";
import {
  handleSendVerificationAction,
  processSchoolVerification,
} from "#lib/server/shared/school-verification.js";

beforeEach(() => {
  vi.clearAllMocks();
  initiateSchoolVerification.mockResolvedValue({ status: "success", token: "token-123" });
  sendEmail.mockResolvedValue("accepted");
  consumeSchoolVerify.mockResolvedValue("allowed");
});

function sendVerification(userId: string) {
  const body = new FormData();
  body.set("email", "41047000s@ntnu.edu.tw");
  return handleSendVerificationAction({
    locals: { user: { id: userId } },
    request: new Request("https://app.nojv.test/settings?/sendVerification", {
      method: "POST",
      body,
    }),
  } as unknown as RequestEvent);
}

describe("handleSendVerificationAction rate limit", () => {
  it("limits sends per user and skips the mailer once limited", async () => {
    let used = 0;
    consumeSchoolVerify.mockImplementation(async () => (++used > 3 ? "limited" : "allowed"));

    for (let i = 0; i < 3; i++) {
      await expect(sendVerification("user-1")).resolves.toEqual({ success: true });
    }
    await expect(sendVerification("user-1")).resolves.toMatchObject({ status: 429 });

    expect(consumeSchoolVerify).toHaveBeenCalledWith("user-1");
    expect(initiateSchoolVerification).toHaveBeenCalledTimes(3);
    expect(sendEmail).toHaveBeenCalledTimes(3);
  });

  it("fails closed when the limiter is unavailable", async () => {
    consumeSchoolVerify.mockResolvedValue("unavailable");
    await expect(sendVerification("user-1")).resolves.toMatchObject({ status: 503 });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("processSchoolVerification email delivery", () => {
  it("reports success only after SMTP accepts the message", async () => {
    const result = await processSchoolVerification("user-1", "41047000s@ntnu.edu.tw");
    expect(result).toEqual({ success: true });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "41047000s@ntnu.edu.tw",
        html: expect.stringContaining("https://app.nojv.test/verify-school?token=token-123"),
      }),
    );
  });

  it("does not report success when delivery is suppressed", async () => {
    sendEmail.mockResolvedValue("suppressed");
    const result = await processSchoolVerification("user-1", "41047000s@ntnu.edu.tw");
    expect(result).toEqual({ error: "Email delivery is unavailable", status: 503 });
  });

  it("does not report success when SMTP fails", async () => {
    sendEmail.mockRejectedValue(new Error("smtp down"));
    const result = await processSchoolVerification("user-1", "41047000s@ntnu.edu.tw");
    expect(result).toEqual({ error: "Failed to send email", status: 500 });
    expect(loggerError).toHaveBeenCalledWith("email send failed", { err: "smtp down" });
  });
});
