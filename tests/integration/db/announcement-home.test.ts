import { describe, expect, it } from "vitest";

import { announcementRepo } from "@nojv/db";

import { testPrisma } from "../../fixtures/factories";

async function createAnnouncement(
  publishedAt: Date,
  translations: { locale: string; title: string }[],
) {
  return testPrisma.announcement.create({
    data: {
      status: "published",
      publishedAt,
      translations: {
        create: translations.map((t) => ({ ...t, content: `${t.title} body` })),
      },
    },
  });
}

describe("homepage announcement translations", () => {
  it("loads only the requested locale and one fallback for announcements without it", async () => {
    const both = await createAnnouncement(new Date("2026-12-03T00:00:00Z"), [
      { locale: "en", title: "English" },
      { locale: "zh-TW", title: "中文" },
    ]);
    const foreign = await createAnnouncement(new Date("2026-12-02T00:00:00Z"), [
      { locale: "ja", title: "日本語" },
      { locale: "en", title: "English only" },
    ]);
    const empty = await createAnnouncement(new Date("2026-12-01T00:00:00Z"), []);

    const rows = await announcementRepo.listPublished(undefined, "zh-TW");

    expect(rows.map((row) => row.id)).toEqual([both.id, foreign.id, empty.id]);
    expect(rows.map((row) => row.translations.map((t) => t.title))).toEqual([
      ["中文"],
      ["English only"],
      [],
    ]);
  });
});
