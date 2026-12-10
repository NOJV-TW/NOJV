export function createReorderable<K extends string | number>({
  keys,
  move,
  enabled = () => true,
}: {
  keys: () => readonly K[];
  move: (from: number, to: number) => void;
  enabled?: () => boolean;
}) {
  let dragged = $state<K | null>(null);
  let dragOver = $state<K | null>(null);

  function reset(): void {
    dragged = null;
    dragOver = null;
  }

  function moveKey(source: K, target: K): void {
    const list = keys();
    const from = list.indexOf(source);
    const to = list.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    move(from, to);
  }

  return {
    get dragged() {
      return dragged;
    },
    get dragOver() {
      return dragOver;
    },
    onDragStart(event: DragEvent, key: K): void {
      if (!enabled()) return;
      dragged = key;
      event.dataTransfer?.setData("text/plain", String(key));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    },
    onDragOver(event: DragEvent, key: K): void {
      if (dragged === null || !enabled()) return;
      event.preventDefault();
      dragOver = dragged === key ? null : key;
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    },
    onDrop(event: DragEvent, target: K): void {
      event.preventDefault();
      const data = event.dataTransfer?.getData("text/plain");
      const source = dragged ?? keys().find((key) => String(key) === data);
      if (source !== undefined && enabled()) moveKey(source, target);
      reset();
    },
    onDragEnd: reset,
    onHandleKeydown(event: KeyboardEvent, key: K): void {
      if (!enabled()) return;
      const list = keys();
      const index = list.indexOf(key);
      const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      const target = index + delta;
      if (delta === 0 || index < 0 || target < 0 || target >= list.length) return;
      event.preventDefault();
      move(index, target);
    },
  };
}
