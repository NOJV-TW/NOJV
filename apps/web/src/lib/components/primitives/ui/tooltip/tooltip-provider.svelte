<script lang="ts">
  import { Tooltip as TooltipPrimitive } from "bits-ui";
  import type { Snippet } from "svelte";
  import { markTooltipProvider, TOOLTIP_DELAY_MS } from "./context.js";

  let { children }: { children: Snippet } = $props();

  markTooltipProvider();
</script>

<TooltipPrimitive.Provider delayDuration={TOOLTIP_DELAY_MS}>
  {@render children()}
</TooltipPrimitive.Provider>
