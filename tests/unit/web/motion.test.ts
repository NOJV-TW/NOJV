import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const reducedMotion = vi.hoisted(() => ({ current: false }));
vi.mock("svelte/motion", () => ({ prefersReducedMotion: reducedMotion }));

const { duration, easeOutSoft, motion } = await import("#lib/utils/motion.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appCss = readFileSync(path.resolve(__dirname, "../../../apps/web/src/app.css"), "utf8");

describe("motion tokens", () => {
  it("mirrors the CSS duration tokens", () => {
    for (const [name, ms] of Object.entries(duration)) {
      expect(appCss).toContain(`--duration-${name}: ${ms}ms;`);
    }
  });

  it("mirrors --ease-out-soft", () => {
    expect(appCss).toContain("--ease-out-soft: cubic-bezier(0.22, 1, 0.36, 1);");
    expect(easeOutSoft(0)).toBe(0);
    expect(easeOutSoft(1)).toBe(1);
    expect(easeOutSoft(0.5)).toBeCloseTo(0.9614, 3);
    let previous = 0;
    for (let t = 0.05; t < 1; t += 0.05) {
      const value = easeOutSoft(t);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it("drops movement to zero under reduced motion", () => {
    reducedMotion.current = false;
    expect(motion(duration.normal)).toBe(240);
    reducedMotion.current = true;
    expect(motion(duration.normal)).toBe(0);
  });
});
