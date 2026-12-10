// @vitest-environment jsdom

import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, it, vi } from "vitest";

import FilterTabs from "#lib/components/primitives/visual/FilterTabs.svelte";
import TabStrip from "#lib/components/primitives/visual/TabStrip.svelte";

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
  if (component) unmount(component);
  component = null;
  document.body.replaceChildren();
});

const tabs = [
  { key: "a", label: "Alpha" },
  { key: "b", label: "Beta" },
  { key: "c", label: "Gamma" },
];

function tabButtons() {
  return [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

it("puts the indicator and the only tab stop on the selected filter tab", () => {
  component = mount(FilterTabs, {
    target: document.body,
    props: { tabs, value: "b", label: "Filter", onSelect: () => undefined },
  });
  const [alpha, beta, gamma] = tabButtons();
  expect(beta?.querySelector("[data-tab-indicator]")).not.toBeNull();
  expect(document.querySelectorAll("[data-tab-indicator]")).toHaveLength(1);
  expect([alpha?.tabIndex, beta?.tabIndex, gamma?.tabIndex]).toEqual([-1, 0, -1]);
});

it("moves the selection with arrow, Home and End keys and wraps around", () => {
  const onSelect = vi.fn();
  component = mount(FilterTabs, {
    target: document.body,
    props: { tabs, value: "a", label: "Filter", onSelect, idPrefix: "f", panelId: "panel" },
  });
  flushSync();
  const [alpha, , gamma] = tabButtons();
  expect(alpha?.id).toBe("f-a");
  expect(alpha?.getAttribute("aria-controls")).toBe("panel");

  alpha?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  alpha?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  alpha?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  gamma?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  flushSync();

  expect(onSelect.mock.calls).toEqual([["c"], ["b"], ["c"], ["a"]]);
  expect(document.activeElement).toBe(alpha);
});

it("renders link tabs with aria-current when TabStrip items carry an href", () => {
  component = mount(TabStrip, {
    target: document.body,
    props: {
      tabs: [
        { value: "public", label: "Public", href: "/problems" },
        { value: "mine", label: "Mine", href: "/problems?tab=mine" },
      ],
      activeTabValue: "mine",
    },
  });
  const links = [...document.querySelectorAll("a")];
  expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "page"]);
  expect(links[1]?.querySelector("[data-tab-indicator]")).not.toBeNull();
});
