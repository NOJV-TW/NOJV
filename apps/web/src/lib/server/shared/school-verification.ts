import { fail } from "@sveltejs/kit";
import { userDomain } from "@nojv/application";
import { getAppBaseUrl, getMailer, renderEmail } from "@nojv/mailer";

import { createLogger } from "../logger";
import { withAction } from "./action-handlers";
import { schoolVerifySendRateLimiter } from "./rate-limiter";
import { extractStudentId, parseSchoolEmail } from "#lib/utils/school.js";

const logger = createLogger("school-verification");

interface SchoolVerificationResult {
  success: true;
}

interface SchoolVerificationError {
  error: string;
  status: 400 | 409 | 500 | 503;
}

export async function processSchoolVerification(
  userId: string,
  email: string,
): Promise<SchoolVerificationResult | SchoolVerificationError> {
  const parsed = parseSchoolEmail(email);
  if (!parsed) {
    return { error: "Invalid school email", status: 400 };
  }

  const username = extractStudentId(parsed.school, parsed.studentId);

  const result = await userDomain.initiateSchoolVerification(
    userId,
    username,
    email.toLowerCase(),
  );

  if (result.status === "error") {
    return { error: result.detail, status: result.httpStatus };
  }

  const verifyUrl = `${getAppBaseUrl()}/verify-school?token=${result.token}`;

  try {
    const delivery = await getMailer().sendEmail({
      to: email,
      subject: "NOJV 學生帳號驗證 · Student Account Verification",
      html: renderEmail({
        heading: "NOJV 帳號驗證 · Account Verification",
        intro:
          "<p>請點擊下方按鈕前往驗證頁面並完成確認。</p><p>Click the button below to open the verification page and confirm.</p>",
        action: { url: verifyUrl, label: "驗證我的帳號 · Verify my account" },
        outro:
          "此連結將在 30 分鐘後失效。若您沒有申請此驗證，請忽略這封信。<br>This link expires in 30 minutes. If you didn't request this, please ignore this email.",
      }),
    });
    if (delivery === "suppressed") {
      logger.error("email delivery suppressed");
      return { error: "Email delivery is unavailable", status: 503 };
    }
  } catch (err) {
    logger.error("email send failed", {
      err: err instanceof Error ? err.message : String(err),
    });
    return { error: "Failed to send email", status: 500 };
  }

  return { success: true };
}

export const handleSendVerificationAction = withAction(async (event) => {
  const user = event.locals.user;
  if (!user) {
    return fail(401, { error: "Unauthorized" });
  }

  const limit = await schoolVerifySendRateLimiter.consume(user.id);
  if (limit === "limited") {
    return fail(429, { error: "Too many requests. Please try again later." });
  }
  if (limit === "unavailable") {
    return fail(503, { error: "Rate limiter unavailable. Please try again later." });
  }

  const formData = await event.request.formData();
  const email = ((formData.get("email") as string | null) ?? "").trim();
  const result = await processSchoolVerification(user.id, email);

  if ("error" in result) {
    return fail(result.status, { error: result.error });
  }

  return { success: true };
});
