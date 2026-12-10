import { createSubscriber } from "svelte/reactivity";

const THEME_TOKENS = {
  success: ["--success", "#2f9d6b"],
  warning: ["--warning", "#c98a1a"],
  destructive: ["--destructive", "#d24a3a"],
  info: ["--info", "#3b82c4"],
  verdictOrange: ["--verdict-orange", "#e0742a"],
  verdictPurple: ["--verdict-purple", "#9a5cd0"],
  verdictCyan: ["--verdict-cyan", "#2bb0b8"],
  chart1: ["--chart-1", "#1d8c9c"],
  chart2: ["--chart-2", "#4d6f8f"],
  chart3: ["--chart-3", "#2f9d6b"],
  chart4: ["--chart-4", "#c98a1a"],
  chart5: ["--chart-5", "#7a8f6d"],
  mutedFg: ["--muted-foreground", "#6b7280"],
  foreground: ["--foreground", "#1f2937"],
  panel: ["--color-panel", "#ffffff"],
} as const;

export type ThemeColors = Record<keyof typeof THEME_TOKENS, string>;

const subscribe = createSubscriber((update) => {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
});

export function readThemeColors(): ThemeColors {
  const entries = Object.entries(THEME_TOKENS) as [
    keyof ThemeColors,
    readonly [string, string],
  ][];
  if (typeof window === "undefined") {
    return Object.fromEntries(
      entries.map(([key, [, fallback]]) => [key, fallback]),
    ) as ThemeColors;
  }
  subscribe();
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    entries.map(([key, [token, fallback]]) => [
      key,
      style.getPropertyValue(token).trim() || fallback,
    ]),
  ) as ThemeColors;
}

export function difficultyColors(colors: ThemeColors): Record<string, string> {
  return { easy: colors.success, medium: colors.warning, hard: colors.destructive };
}
