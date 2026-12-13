import { test, expect } from "@playwright/test";
import path from "node:path";

const teacherAuth = path.resolve(import.meta.dirname, "../fixtures/auth-states/teacher.json");

const COURSE_ID = "course_os-lab-spring-2026";

test.describe("Course Management", () => {
  test("teacher can access course detail (manage entrypoint)", async ({ browser }) => {
    const context = await browser.newContext({ storageState: teacherAuth });
    const page = await context.newPage();
    await page.goto(`/courses/${COURSE_ID}`);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByText("Operating Systems Lab")).toBeVisible();
    await context.close();
  });

  test("course rows keep scores on the right and fit narrow screens", async ({ browser }) => {
    const context = await browser.newContext({
      storageState: teacherAuth,
      viewport: { width: 1280, height: 900 },
    });
    try {
      const page = await context.newPage();
      await page.goto(`/courses/${COURSE_ID}`);
      const row = page
        .locator('main a[href^="/assignments/"]')
        .filter({ hasText: "Average" })
        .first();
      await expect(row).toBeVisible();
      const exam = page
        .locator('main a[href^="/exams/"]')
        .filter({ hasText: "Entered" })
        .first();
      await expect(exam).toContainText(/Entered\s*\d+\/\d+/);
      await page.evaluate(() => document.fonts.ready);
      const bounds = (await row.boundingBox())!;
      const average = (await row.getByText("Average", { exact: true }).boundingBox())!;
      expect(average.x).toBeGreaterThan(bounds.x + bounds.width / 2);

      await page.setViewportSize({ width: 360, height: 800 });
      await expect(row).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(360);
    } finally {
      await context.close();
    }
  });

  test("teacher can access members management page", async ({ browser }) => {
    const context = await browser.newContext({ storageState: teacherAuth });
    const page = await context.newPage();
    await page.goto(`/courses/${COURSE_ID}/members`);
    await expect(page.getByRole("main")).toBeVisible();
    await context.close();
  });

  test("teacher can access assignments management page", async ({ browser }) => {
    const context = await browser.newContext({ storageState: teacherAuth });
    const page = await context.newPage();
    await page.goto(`/courses/${COURSE_ID}/assignments`);
    await expect(page.getByRole("main")).toBeVisible();
    await context.close();
  });

  test("teacher can access exams management page", async ({ browser }) => {
    const context = await browser.newContext({ storageState: teacherAuth });
    const page = await context.newPage();
    await page.goto(`/courses/${COURSE_ID}/exams`);
    await expect(page.getByRole("main")).toBeVisible();
    await context.close();
  });

  test("teacher can access settings page", async ({ browser }) => {
    const context = await browser.newContext({ storageState: teacherAuth });
    const page = await context.newPage();
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`/courses/${COURSE_ID}/settings`);
    const tabs = page.locator('[data-slot="course-tab-bar"]');
    await expect(
      tabs.locator('[aria-current="page"]').getByText("Settings", { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        tabs
          .locator("a")
          .evaluateAll(
            (links) => new Set(links.map((link) => link.getBoundingClientRect().top)).size,
          ),
      )
      .toBe(1);
    await expect(page.getByRole("main")).toBeVisible();
    await context.close();
  });
});
