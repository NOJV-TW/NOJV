import { expect, test, type Page } from "@playwright/test";

import { psql, signInWithPassword } from "./_disposable-user";
import { enrollTotp, nextTotp, unlockSecuritySettings } from "./_two-factor";

const RUN = Date.now();
const users = ["factor", "nofactor"].map((kind) => ({
  id: `device-stepup-${kind}-${String(RUN)}`,
  email: `device-stepup-${kind}-${String(RUN)}@nojv.local`,
  username: `device-${kind}-${String(RUN)}`,
}));
const [withFactor, withoutFactor] = users as [(typeof users)[0], (typeof users)[0]];

const cliHeaders = { "x-nojv-client": "cli/9.9.9" };

async function startDeviceSignIn(
  page: Page,
): Promise<{ deviceCode: string; userCode: string }> {
  const response = await page.request.post("/api/device-authorizations", {
    data: { clientName: "nojv CLI on e2e" },
    headers: cliHeaders,
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { deviceCode: string; userCode: string };
}

async function exchange(page: Page, deviceCode: string): Promise<number> {
  const response = await page.request.post("/api/device-authorizations/token", {
    data: { deviceCode },
    headers: cliHeaders,
  });
  return response.status();
}

test.describe("CLI device approval", () => {
  test.describe.configure({ retries: 0 });
  test.setTimeout(150_000);

  test.beforeAll(async () => {
    await psql(
      users
        .map(
          (user) => `
      INSERT INTO "User" (id, email, username, name, "emailVerified", "createdAt", "updatedAt")
      VALUES ('${user.id}', '${user.email}', '${user.username}', 'Device E2E', true, NOW(), NOW());
      INSERT INTO "Account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
      SELECT '${user.id}-account', '${user.id}', 'credential', '${user.id}', password, NOW(), NOW()
      FROM "Account"
      WHERE "userId" = (SELECT id FROM "User" WHERE email = 'student@nojv.local')
        AND "providerId" = 'credential';`,
        )
        .join("\n"),
    );
  });

  test.afterAll(async () => {
    await psql(`DELETE FROM "User" WHERE id IN (${users.map((u) => `'${u.id}'`).join(", ")});`);
  });

  test("a signed-out visitor keeps the code through sign-in", async ({ page }) => {
    const grant = await startDeviceSignIn(page);
    await page.goto(`/device?code=${grant.userCode}`);
    await expect(page).toHaveURL(
      `/signin?returnTo=${encodeURIComponent(`/device?code=${grant.userCode}`)}`,
    );
  });

  test("a user with a factor steps up and allows the device without reloading", async ({
    browser,
  }) => {
    const enrolContext = await browser.newContext();
    const enrolPage = await enrolContext.newPage();
    const context = await browser.newContext();
    const page = await context.newPage();

    await signInWithPassword(enrolPage, withFactor.email);
    await signInWithPassword(page, withFactor.email);
    await unlockSecuritySettings(enrolPage);
    const { secret, verificationCode } = await enrollTotp(enrolPage);

    const grant = await startDeviceSignIn(page);
    await page.goto(`/device?code=${grant.userCode}`);
    const code = page.locator('input[name="code"]');
    await expect(code).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);

    await code.fill(await nextTotp(secret, verificationCode));
    await page.getByRole("button", { name: "Unlock" }).click();

    const allow = page.getByRole("button", { name: "Allow" });
    await expect(allow).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(new RegExp(`/device\\?code=${grant.userCode}$`));
    await allow.click();
    await expect(page.getByRole("heading", { name: "Device signed in" })).toBeVisible();
    expect(await exchange(page, grant.deviceCode)).toBe(200);

    await enrolContext.close();
    await context.close();
  });

  test("a user without a factor is sent to enrol and comes back to the same code", async ({
    page,
  }) => {
    await signInWithPassword(page, withoutFactor.email);
    const grant = await startDeviceSignIn(page);
    await page.goto(`/device?code=${grant.userCode}`);

    await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
    const setup = page.getByRole("link", { name: "Set up an authenticator or passkey" });
    await expect(setup).toBeVisible();
    const href = await setup.getAttribute("href");
    expect(href).toBe(
      `/settings?setupSecurity=1&returnTo=${encodeURIComponent(`/device?code=${grant.userCode}`)}`,
    );

    await unlockSecuritySettings(page, href ?? "");
    await enrollTotp(page);

    await expect(page).toHaveURL(new RegExp(`/device\\?code=${grant.userCode}$`), {
      timeout: 10_000,
    });
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.getByRole("heading", { name: "Device signed in" })).toBeVisible();
    expect(await exchange(page, grant.deviceCode)).toBe(200);
  });
});
