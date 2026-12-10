// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { problemDomain } from "@nojv/application";

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("#lib/services/api.js", () => ({
  api: { problems: { list: mocks.list, fork: vi.fn() } },
  apiErrorMessage: vi.fn(),
}));
vi.mock("#lib/stores/toast.js", () => ({ toasts: { error: vi.fn() } }));
vi.mock("#lib/components/features/problem/listings/ProblemFilterSidebar.svelte", async () => ({
  default: (await import("../../fixtures/web/empty-component.svelte")).default,
}));

import PublicProblemsRefresh from "./fixtures/public-problems-refresh.svelte";

function problem(id: string, title: string): problemDomain.ProblemCardWithStatus {
  return {
    acceptanceRate: 0,
    bookmarked: false,
    difficulty: "easy",
    displayId: 1,
    id,
    judgeType: "standard",
    type: "standard",
    status: null,
    tags: [],
    title,
    totalSubmissions: 0,
  } as problemDomain.ProblemCardWithStatus;
}

function result(
  problems: problemDomain.ProblemCardWithStatus[],
): problemDomain.ProblemListResult {
  return { page: 1, pageSize: 1, problems, totalCount: 10, statusCounts: null };
}

describe("PublicProblemsTab infinite scroll", () => {
  let intersect: (() => void) | undefined;
  let component: ReturnType<typeof mount> | undefined;
  let target: HTMLDivElement | undefined;

  beforeEach(() => {
    mocks.list.mockReset();
    intersect = undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          intersect = () => callback([{ isIntersecting: true }]);
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(async () => {
    if (component) await unmount(component);
    target?.remove();
    vi.unstubAllGlobals();
  });

  it("drops a page that resolves after the filtered result changed", async () => {
    let resolvePage: (value: {
      items: problemDomain.ProblemCardWithStatus[];
    }) => void = () => {};
    mocks.list.mockReturnValue(
      new Promise((resolve) => {
        resolvePage = resolve;
      }),
    );
    target = document.createElement("div");
    document.body.append(target);
    component = mount(PublicProblemsRefresh, {
      target,
      props: { initial: result([problem("old-1", "Old filter first")]) },
    });
    flushSync();

    intersect?.();
    expect(mocks.list).toHaveBeenCalledTimes(1);

    (component as { refresh: (next: problemDomain.ProblemListResult) => void }).refresh(
      result([problem("new-1", "New filter first")]),
    );
    flushSync();

    resolvePage({ items: [problem("old-2", "Old filter second")] });
    await tick();
    await tick();

    expect(target.textContent).toContain("New filter first");
    expect(target.textContent).not.toContain("Old filter second");
  });
});
