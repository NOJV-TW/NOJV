import { describe, expect, it, vi } from "vitest";

import { createReorderable } from "#lib/utils/reorderable.svelte.js";

function dragEvent(data = "") {
  const store = { value: data };
  return {
    preventDefault: vi.fn(),
    dataTransfer: {
      effectAllowed: "",
      dropEffect: "",
      setData: (_type: string, value: string) => {
        store.value = value;
      },
      getData: () => store.value,
    },
  } as unknown as DragEvent;
}

function keyEvent(key: string) {
  return { key, preventDefault: vi.fn() } as unknown as KeyboardEvent;
}

describe("createReorderable", () => {
  it("moves the dragged key onto the drop target and clears drag state", () => {
    const move = vi.fn();
    const reorder = createReorderable({ keys: () => ["a", "b", "c"], move });

    reorder.onDragStart(dragEvent(), "a");
    reorder.onDragOver(dragEvent(), "c");
    expect(reorder.dragOver).toBe("c");
    reorder.onDrop(dragEvent(), "c");

    expect(move).toHaveBeenCalledWith(0, 2);
    expect(reorder.dragged).toBeNull();
    expect(reorder.dragOver).toBeNull();
  });

  it("falls back to the transferred key when no drag started here", () => {
    const move = vi.fn();
    const reorder = createReorderable({ keys: () => [0, 1, 2], move });

    reorder.onDrop(dragEvent("2"), 0);
    reorder.onDrop(dragEvent(""), 1);

    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith(2, 0);
  });

  it("moves with arrow keys inside bounds only", () => {
    const move = vi.fn();
    const reorder = createReorderable({ keys: () => ["a", "b"], move });

    reorder.onHandleKeydown(keyEvent("ArrowUp"), "a");
    reorder.onHandleKeydown(keyEvent("ArrowDown"), "a");
    reorder.onHandleKeydown(keyEvent("Enter"), "b");

    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith(0, 1);
  });

  it("ignores drag and keyboard input while disabled", () => {
    const move = vi.fn();
    const reorder = createReorderable({ keys: () => [0, 1], move, enabled: () => false });

    const start = dragEvent();
    reorder.onDragStart(start, 0);
    reorder.onDragOver(dragEvent(), 1);
    reorder.onDrop(dragEvent("0"), 1);
    reorder.onHandleKeydown(keyEvent("ArrowDown"), 0);

    expect(reorder.dragged).toBeNull();
    expect(move).not.toHaveBeenCalled();
  });
});
