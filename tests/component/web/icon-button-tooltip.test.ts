// @vitest-environment jsdom

import { mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CopyButton from "#lib/components/primitives/ui/CopyButton.svelte";
import HelpTooltip from "#lib/components/primitives/ui/HelpTooltip.svelte";

let component: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (component) unmount(component);
  component = null;
  document.body.replaceChildren();
});

function hover(element: Element) {
  element.dispatchEvent(
    new PointerEvent("pointerenter", { bubbles: true, pointerType: "mouse" }),
  );
  element.dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }),
  );
}

function tooltipContent() {
  return document.body.querySelector<HTMLElement>("[data-tooltip-content]");
}

describe("icon button tooltips", () => {
  it("names an icon-only button with aria-label and shows the name in the shared tooltip", async () => {
    const target = document.createElement("div");
    document.body.append(target);
    component = mount(CopyButton, { target, props: { text: "abc", label: "Copy input" } });

    const button = target.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("Copy input");
    expect(button.hasAttribute("title")).toBe(false);

    hover(button);
    await vi.waitFor(() => expect(tooltipContent()?.textContent).toContain("Copy input"));
    expect(tooltipContent()!.className).toContain("z-[var(--z-tooltip)]");
  });

  it("renders HelpTooltip with the same tooltip look", async () => {
    const target = document.createElement("div");
    document.body.append(target);
    component = mount(HelpTooltip, {
      target,
      props: { text: "Frozen scoreboards hide results" },
    });

    const trigger = target.querySelector("button")!;
    expect(trigger.getAttribute("aria-label")).toBe("Frozen scoreboards hide results");

    hover(trigger);
    await vi.waitFor(() =>
      expect(tooltipContent()?.textContent).toContain("Frozen scoreboards hide results"),
    );
    expect(tooltipContent()!.className).toContain("text-caption");
  });
});
