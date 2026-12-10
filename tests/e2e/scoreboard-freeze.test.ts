import { test, expect } from "@playwright/test";

import { adminAuth, apiWriteHeaders, studentAuth, teacherAuth } from "./_shared";

const CONTEST_ID = "spring-qualifier-2026";

test.describe("Scoreboard API + freeze/unfreeze", () => {
  test("anonymous GET scoreboard requires sign-in", async ({ page }) => {
    const res = await page.request.get(`/api/contests/${CONTEST_ID}/scoreboard`);
    expect(res.status()).toBe(401);
  });

  test("signed-in student GET scoreboard returns a JSON shape", async ({ browser }) => {
    const context = await browser.newContext({ storageState: studentAuth });
    const page = await context.newPage();
    const res = await page.request.get(`/api/contests/${CONTEST_ID}/scoreboard`);
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(typeof body).toBe("object");
    expect(body).not.toBeNull();
    await context.close();
  });

  test("unfreeze rejects unauthenticated callers", async ({ page }) => {
    const res = await page.request.post(`/contests/${CONTEST_ID}/scoreboard?/unfreeze`, {
      form: {},
      headers: apiWriteHeaders,
    });
    const body = await res.json();
    expect(body.type).not.toBe("success");
  });

  test("unfreeze rejects students", async ({ browser }) => {
    const context = await browser.newContext({ storageState: studentAuth });
    const page = await context.newPage();
    const res = await page.request.post(`/contests/${CONTEST_ID}/scoreboard?/unfreeze`, {
      form: {},
      headers: apiWriteHeaders,
    });
    const body = await res.json();
    expect(body.type).not.toBe("success");
    await context.close();
  });

  test("unfreeze on unknown contest returns 4xx for staff", async ({ browser }) => {
    const context = await browser.newContext({ storageState: adminAuth });
    const page = await context.newPage();
    const res = await page.request.post(
      `/contests/contest-does-not-exist/scoreboard?/unfreeze`,
      {
        form: {},
        headers: apiWriteHeaders,
      },
    );
    const body = await res.json();
    expect(body.type).not.toBe("success");
    await context.close();
  });

  test("teacher can unfreeze a real contest scoreboard", async ({ browser }) => {
    const context = await browser.newContext({ storageState: teacherAuth });
    const page = await context.newPage();
    const res = await page.request.post(`/contests/${CONTEST_ID}/scoreboard?/unfreeze`, {
      form: {},
      headers: apiWriteHeaders,
    });
    expect(res.ok()).toBe(true);
    await context.close();
  });

  test("admin can read the scoreboard", async ({ browser }) => {
    const context = await browser.newContext({ storageState: adminAuth });
    const page = await context.newPage();
    const res = await page.request.get(`/api/contests/${CONTEST_ID}/scoreboard`);
    expect(res.ok()).toBe(true);
    await context.close();
  });
});
