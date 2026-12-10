// @vitest-environment jsdom

import { mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import EditorActionBar from "#lib/components/features/problem/editors/EditorActionBar.svelte";
import { m } from "#lib/paraglide/messages.js";

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function renderBar(props: Record<string, unknown>) {
  const target = document.createElement("div");
  document.body.append(target);
  const component = mount(EditorActionBar, {
    target,
    props: {
      isRunning: false,
      isSubmitting: false,
      hasSubmittableSource: true,
      availableLanguageCount: 1,
      onRun: vi.fn(),
      onSubmit: vi.fn(),
      ...props,
    },
  });
  cleanup = async () => {
    await unmount(component);
    target.remove();
  };
  await tick();
  return target;
}

function buttonWith(target: HTMLElement, text: string) {
  return [...target.querySelectorAll("button")].find((button) =>
    button.textContent.includes(text),
  )!;
}

function describedReason(button: HTMLButtonElement) {
  const id = button.getAttribute("aria-describedby");
  const reason = id ? document.getElementById(id) : null;
  expect(reason?.closest('[role="status"]')).not.toBeNull();
  return reason?.textContent.trim();
}

describe("EditorActionBar", () => {
  it("disables submit, counts down and explains the wait", async () => {
    const target = await renderBar({ cooldownUntil: Date.now() + 30_000 });
    const submit = buttonWith(target, m.editor_submitCooldown({ seconds: 30 }));
    expect(submit.disabled).toBe(true);
    expect(submit.title).toBe("");
    expect(describedReason(submit)).toBe(m.editor_submitCooldownTooltip());
  });

  it("shows why submit is disabled when attempts are used up", async () => {
    const target = await renderBar({ attemptsExhausted: true });
    const submit = buttonWith(target, m.editor_submitButton());
    expect(submit.disabled).toBe(true);
    expect(describedReason(submit)).toBe(m.editor_attemptsExhaustedTooltip());
    expect(buttonWith(target, m.editor_run()).hasAttribute("aria-describedby")).toBe(false);
  });

  it("states an empty source once for both buttons", async () => {
    const target = await renderBar({ hasSubmittableSource: false });
    const run = buttonWith(target, m.editor_run());
    const submit = buttonWith(target, m.editor_submitButton());
    expect(describedReason(run)).toBe(m.editor_emptySourceTooltip());
    expect(submit.getAttribute("aria-describedby")).toBe(run.getAttribute("aria-describedby"));
    expect(target.querySelector('[role="status"]')?.textContent.trim()).toBe(
      m.editor_emptySourceTooltip(),
    );
  });

  it("shows autosave progress neutrally and only warns when saving failed", async () => {
    let target = await renderBar({ draftEnabled: true, isDirty: true });
    expect(target.textContent).toContain(m.draft_saving());
    expect(target.querySelector(".text-warning")).toBeNull();
    await cleanup?.();

    target = await renderBar({ draftEnabled: true, isDirty: false, lastSavedAt: Date.now() });
    expect(target.textContent).toContain(m.draft_saved());
    await cleanup?.();

    target = await renderBar({ draftEnabled: true, isDirty: true, saveFailed: true });
    expect(target.querySelector(".text-warning")?.textContent).toContain(m.draft_unsaved());
  });
});
