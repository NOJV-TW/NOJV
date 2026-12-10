<script lang="ts">
  import { Tooltip as TooltipPrimitive } from "bits-ui";
  import type { Snippet } from "svelte";
  import { cn } from "#lib/utils/css.js";
  import { hasTooltipProvider, TOOLTIP_DELAY_MS } from "./context.js";

  type Props = Omit<TooltipPrimitive.TriggerProps, "child" | "children" | "disabled"> & {
    content: string;
    side?: "top" | "right" | "bottom" | "left" | undefined;
    disabled?: boolean | undefined;
    contentClass?: string | undefined;
    child: Snippet<[{ props: Record<string, unknown> }]>;
  };

  let {
    content,
    side = "top",
    disabled = false,
    contentClass,
    child: renderTrigger,
    ...triggerProps
  }: Props = $props();

  const provided = hasTooltipProvider();
</script>

{#snippet tooltip()}
  <TooltipPrimitive.Root {disabled}>
    <TooltipPrimitive.Trigger {...triggerProps}>
      {#snippet child({ props })}
        {@render renderTrigger({ props })}
      {/snippet}
    </TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        {side}
        sideOffset={4}
        class={cn(
          "z-[var(--z-tooltip)] max-w-xs rounded-md border border-border bg-popover px-3 py-2 text-caption text-popover-foreground shadow-hover",
          contentClass,
        )}
      >
        {content}
        <TooltipPrimitive.Arrow class="fill-popover stroke-border" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>
{/snippet}

{#if provided}
  {@render tooltip()}
{:else}
  <TooltipPrimitive.Provider delayDuration={TOOLTIP_DELAY_MS}>
    {@render tooltip()}
  </TooltipPrimitive.Provider>
{/if}
