import { getContext, setContext } from "svelte";

const key = Symbol("nojv-tooltip-provider");

export const TOOLTIP_DELAY_MS = 200;

export function markTooltipProvider(): void {
  setContext(key, true);
}

export function hasTooltipProvider(): boolean {
  return getContext<boolean | undefined>(key) === true;
}
