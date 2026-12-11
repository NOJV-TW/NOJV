// @vitest-environment jsdom

import { mount, unmount } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { m } from "#lib/paraglide/messages.js";
import RootError from "../../../apps/web/src/routes/+error.svelte";
import AppError from "../../../apps/web/src/routes/(app)/+error.svelte";

const state = vi.hoisted(() => ({ page: { status: 404, error: { message: "Not Found" } } }));

vi.mock("$app/state", () => state);

vi.mock("@lucide/svelte", async () => ({
  AlertTriangle: (await import("../../fixtures/web/empty-component.svelte")).default,
}));

function render(component: typeof RootError) {
  const target = document.createElement("div");
  document.body.append(target);
  const instance = mount(component, { target });
  const text = target.textContent ?? "";
  unmount(instance);
  target.remove();
  return text;
}

describe.each([
  ["root", RootError],
  ["app", AppError],
])("%s error page", (_name, component) => {
  it("says the page was not found for a 404", () => {
    Object.assign(state.page, { status: 404, error: { message: "Not Found" } });
    const text = render(component);
    expect(text).toContain(m.error_pageMissing());
    expect(text).not.toContain(m.error_unexpected());
  });

  it("keeps the generic heading for a server error", () => {
    Object.assign(state.page, { status: 500, error: { message: "Internal Error" } });
    expect(render(component)).toContain(m.error_unexpected());
  });
});
