const INDICATOR = "[data-tab-indicator]";

function findIndicator(track: HTMLElement | undefined) {
  return track?.querySelector<HTMLElement>(INDICATOR) ?? undefined;
}

export function useTabIndicator(track: () => HTMLElement | undefined, active: () => unknown) {
  let from: DOMRect | undefined;

  $effect.pre(() => {
    active();
    from = findIndicator(track())?.getBoundingClientRect();
  });

  $effect(() => {
    active();
    const indicator = findIndicator(track());
    const start = from;
    from = undefined;
    if (!indicator || !start || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const end = indicator.getBoundingClientRect();
    if (start.left === end.left && start.width === end.width) return;
    const tokens = getComputedStyle(indicator);
    indicator.animate(
      [
        {
          transform: `translateX(${String(start.left - end.left)}px)`,
          width: `${String(start.width)}px`,
        },
        { transform: "translateX(0)", width: `${String(end.width)}px` },
      ],
      {
        duration: Number.parseFloat(tokens.getPropertyValue("--duration-normal")) || 0,
        easing: tokens.getPropertyValue("--ease-out-soft").trim() || "ease-out",
      },
    );
  });
}
