import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { checkDesignTokens, scanDesignTokens } from "../../../scripts/check-design-tokens.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("design token check", () => {
  it.each([
    '<p class="mt-1 text-xs text-destructive">',
    '<label class="text-sm font-medium">',
    '"flex h-10 text-base md:text-sm"',
    '<h2 class="text-lg font-semibold">',
    '<h1 class="text-2xl">',
    '<span class="text-[10px]">',
    '<span class="text-[length:0.625rem]">',
    '<div class="divide-y" style="border-color: var(--border-subtle);">',
  ])("rejects %s", (source) => {
    expect(checkDesignTokens(source)).toHaveLength(1);
  });

  it.each([
    '<p class="text-caption text-muted-foreground">',
    '<label class="text-body-sm font-medium">',
    '<span class="text-micro">',
    '<span class="align-[0.4em] text-[0.5em]">',
    '<div class="divide-y divide-border-subtle">',
    '<span class="context-sm max-w-text-sm">',
  ])("accepts %s", (source) => {
    expect(checkDesignTokens(source)).toEqual([]);
  });

  it("reports the line of each violation", () => {
    expect(checkDesignTokens('<p class="text-caption">\n<p class="text-xs">')).toEqual([
      { line: 2, message: expect.stringContaining("type scale") as string },
    ]);
  });

  it("finds no violations in apps/web/src", () => {
    expect(scanDesignTokens(repoRoot)).toEqual([]);
  });
});
