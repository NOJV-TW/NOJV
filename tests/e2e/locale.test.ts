import { test, expect, type BrowserContext } from "@playwright/test";

import { ORIGIN, studentAuth } from "./_shared";

async function setLocaleCookie(context: BrowserContext, locale: "en" | "zh-TW"): Promise<void> {
  await context.addCookies([
    {
      name: "PARAGLIDE_LOCALE",
      value: locale,
      domain: new URL(ORIGIN).hostname,
      path: "/",
      httpOnly: false,
      secure: false,
      sameSite: "Lax",
    },
  ]);
}

test.describe("Locale routing — en vs zh-TW", () => {
  for (const [locale, title, example] of [
    ["en", "Programming submission verdicts", "Why a sample can pass but still get WA"],
    ["zh-TW", "程式提交評測結果指南", "為什麼範例通過，提交卻得到 WA？"],
  ] as const) {
    test(`verdict guide is readable without JavaScript in ${locale}`, async ({ browser }) => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 360, height: 800 },
      });
      try {
        await setLocaleCookie(context, locale);
        const page = await context.newPage();
        const response = await page.goto(`${ORIGIN}/verdicts`);
        expect(response?.status()).toBe(200);
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          "href",
          "https://nojv.tw/verdicts",
        );
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
        await expect(page.getByRole("heading", { name: example })).toBeVisible();
        await expect(page.getByRole("rowheader")).toHaveText([
          "AC",
          "WA",
          "TLE",
          "MLE",
          "RE",
          "CE",
          "SE",
        ]);
        await expect(page.locator('main a[href="/environment"]')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
      } finally {
        await context.close();
      }
    });
  }

  for (const [locale, heading] of [
    ["en", "Announcements"],
    ["zh-TW", "公告"],
  ] as const) {
    test(`home cards fit a narrow viewport in ${locale}`, async ({ page }) => {
      await setLocaleCookie(page.context(), locale);
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto("/");
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const preview = page
        .locator("main button")
        .filter({ has: page.locator("time") })
        .first();
      await expect(preview).toBeVisible();
      await preview.locator("h3 span").evaluate((title) => {
        title.textContent = "Announcement".repeat(8);
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    });
  }

  test("default locale (en) renders English copy on the dashboard", async ({ browser }) => {
    const context = await browser.newContext({ storageState: studentAuth });
    await setLocaleCookie(context, "en");
    const page = await context.newPage();
    await page.goto("/dashboard");
    await expect(page.getByText("Overview").first()).toBeVisible({ timeout: 10_000 });
    await context.close();
  });

  test("zh-TW cookie swaps the dashboard copy to traditional Chinese", async ({ browser }) => {
    const context = await browser.newContext({ storageState: studentAuth });
    await setLocaleCookie(context, "zh-TW");
    const page = await context.newPage();
    await page.goto("/dashboard");
    await expect(page.getByText("總覽").first()).toBeVisible({ timeout: 10_000 });
    await context.close();
  });

  test("zh-TW cookie applies to /courses listing", async ({ browser }) => {
    const context = await browser.newContext({ storageState: studentAuth });
    await setLocaleCookie(context, "zh-TW");
    const page = await context.newPage();
    await page.goto("/courses");
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByText("Operating Systems Lab")).toBeVisible();
    await context.close();
  });

  test("zh-TW cookie applies to /contests listing", async ({ browser }) => {
    const context = await browser.newContext({ storageState: studentAuth });
    await setLocaleCookie(context, "zh-TW");
    const page = await context.newPage();
    await page.goto("/contests");
    await expect(page.getByRole("main")).toBeVisible();
    await context.close();
  });

  test("auth gate still fires regardless of locale cookie", async ({ browser }) => {
    const context = await browser.newContext();
    await setLocaleCookie(context, "zh-TW");
    const page = await context.newPage();
    await page.goto("/problems");
    await expect(page).toHaveURL(/signin/);
    await context.close();
  });
});
