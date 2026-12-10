import { setTimeout as sleep } from "node:timers/promises";

import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { expect, type Page } from "@playwright/test";

import { readLiveSession } from "./_shared";

const EMAIL_OTP = "314159";

export function currentTotp(secretBase32: string): Promise<string> {
  return createOTP(new TextDecoder().decode(base32.decode(secretBase32))).totp();
}

export async function nextTotp(secretBase32: string, previousCode: string): Promise<string> {
  await sleep(30_000 - (Date.now() % 30_000) + 250);
  const code = await currentTotp(secretBase32);
  if (code === previousCode) {
    throw new Error("TOTP code did not advance at the next 30-second boundary.");
  }
  return code;
}

export async function unlockSecuritySettings(
  page: Page,
  path = "/settings?setupSecurity=1",
): Promise<void> {
  await page.goto(path);
  const dialog = page.getByRole("dialog", { name: "Verify to edit security settings" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Email me a code" }).click();
  const otpInput = dialog.getByLabel("6-digit email code");
  await expect(otpInput).toBeVisible();

  const [{ user }, { storeSecuritySetupOtp }] = await Promise.all([
    readLiveSession(page),
    import("@nojv/application"),
  ]);
  await storeSecuritySetupOtp(user.id, EMAIL_OTP);
  await otpInput.fill(EMAIL_OTP);
  await dialog.getByRole("button", { name: "Verify and continue" }).click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
}

export function settingsMethodRow(page: Page, method: string) {
  return page.getByText(method, { exact: true }).locator("xpath=../..");
}

export async function enrollTotp(
  page: Page,
): Promise<{ secret: string; verificationCode: string }> {
  await settingsMethodRow(page, "Authenticator app (TOTP)")
    .getByRole("button", { name: "Set up", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Authenticator app (TOTP)" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Set up", exact: true }).click();

  const manualKey = dialog.locator("code").first();
  await expect(manualKey).toBeVisible({ timeout: 10_000 });
  const secret = ((await manualKey.textContent()) ?? "").trim();
  if (!secret) throw new Error("TOTP enrollment did not expose a manual key.");

  await dialog.locator('input[type="checkbox"]').check();
  const verificationCode = await currentTotp(secret);
  await dialog
    .locator('form[action="?/confirmTotpSetup"] input[name="code"]')
    .fill(verificationCode);
  await dialog.getByRole("button", { name: "Confirm and finish setup" }).click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  return { secret, verificationCode };
}
