import { get } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toasts } from "#lib/stores/toast.js";

describe("toast store timing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    for (const toast of get(toasts)) toasts.remove(toast.id);
    vi.useRealTimers();
  });

  it("keeps errors on screen twice as long as other toasts", () => {
    const info = toasts.info("saved");
    const error = toasts.error("failed");
    vi.advanceTimersByTime(4000);
    expect(get(toasts).map((t) => t.id)).toEqual([error]);
    expect(info).not.toBe(error);
    vi.advanceTimersByTime(4000);
    expect(get(toasts)).toEqual([]);
  });

  it("pauses the dismiss timer and resumes with the remaining time", () => {
    const id = toasts.info("hello");
    vi.advanceTimersByTime(3000);
    toasts.pause(id);
    vi.advanceTimersByTime(10_000);
    expect(get(toasts).map((t) => t.id)).toEqual([id]);
    toasts.resume(id);
    vi.advanceTimersByTime(999);
    expect(get(toasts).map((t) => t.id)).toEqual([id]);
    vi.advanceTimersByTime(1);
    expect(get(toasts)).toEqual([]);
  });

  it("leaves toasts without a timer alone", () => {
    const id = toasts.info("sticky", { duration: 0 });
    toasts.pause(id);
    toasts.resume(id);
    vi.advanceTimersByTime(60_000);
    expect(get(toasts).map((t) => t.id)).toEqual([id]);
  });
});
