// @vitest-environment jsdom

import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it } from "vitest";

import AnalyticsConsent from "#lib/components/primitives/layout/AnalyticsConsent.svelte";
import { m } from "#lib/paraglide/messages.js";

const SCRIPT = 'script[data-nojv-analytics="gtag"]';
const cleanup: (() => Promise<void>)[] = [];

function render() {
  const target = document.createElement("div");
  document.body.append(target);
  const component = mount(AnalyticsConsent, { target });
  flushSync();
  cleanup.push(async () => {
    await unmount(component);
    target.remove();
  });
  return target;
}

function click(target: HTMLElement, label: string) {
  const button = [...target.querySelectorAll("button")].find(
    (candidate) => candidate.textContent.trim() === label,
  );
  button!.click();
  flushSync();
}

describe("analytics consent banner", () => {
  afterEach(async () => {
    for (const fn of cleanup.splice(0)) await fn();
    document.head.querySelector(SCRIPT)?.remove();
    localStorage.clear();
  });

  it("loads Google Analytics only after the visitor accepts", () => {
    const target = render();
    expect(target.querySelector("section")).not.toBeNull();
    expect(document.head.querySelector(SCRIPT)).toBeNull();

    click(target, m.analyticsConsent_accept());
    expect(document.head.querySelector(SCRIPT)).not.toBeNull();
    expect(target.querySelector("section")).toBeNull();
    expect(localStorage.getItem("nojv-analytics-consent")).toBe("granted");
  });

  it("stays off and hidden after the visitor declines", () => {
    click(render(), m.analyticsConsent_decline());
    expect(document.head.querySelector(SCRIPT)).toBeNull();

    const target = render();
    expect(target.querySelector("section")).toBeNull();
    expect(document.head.querySelector(SCRIPT)).toBeNull();
  });
});
