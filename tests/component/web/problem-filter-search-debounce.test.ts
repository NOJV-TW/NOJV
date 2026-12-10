// @vitest-environment jsdom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock("$app/navigation", () => ({ goto: mocks.goto }));
vi.mock("@lucide/svelte", async () => {
  const icon = (await import("../../fixtures/web/empty-component.svelte")).default;
  return {
    ArrowDownNarrowWide: icon,
    ArrowUpNarrowWide: icon,
    Check: icon,
    RotateCcw: icon,
    Search: icon,
  };
});

import ProblemFilterSidebar from "#lib/components/features/problem/listings/ProblemFilterSidebar.svelte";

describe("ProblemFilterSidebar search debounce", () => {
  afterEach(() => {
    vi.useRealTimers();
    mocks.goto.mockReset();
  });

  it("does not navigate after unmounting with a pending search", async () => {
    vi.useFakeTimers();
    const target = document.createElement("div");
    document.body.append(target);
    const component = mount(ProblemFilterSidebar, {
      target,
      props: {
        publicResult: {
          page: 1,
          pageSize: 20,
          problems: [],
          totalCount: 0,
          statusCounts: null,
        },
        loggedIn: false,
      },
    });
    flushSync();

    const input = target.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("search input not rendered");
    input.value = "graph";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    await unmount(component);
    target.remove();
    vi.advanceTimersByTime(1000);

    expect(mocks.goto).not.toHaveBeenCalled();
  });
});
