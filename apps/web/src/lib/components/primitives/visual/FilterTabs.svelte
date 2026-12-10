<script lang="ts" generics="K extends string">
  import type { Snippet } from "svelte";
  import { cn } from "#lib/utils/css.js";
  import { useTabIndicator } from "./tab-indicator.svelte.js";

  interface FilterTab {
    key: K;
    label: string;
    count?: number;
    tour?: string;
  }

  interface Props {
    tabs: FilterTab[];
    value: K;
    label: string;
    onSelect: (key: K) => void;
    size?: "default" | "dense" | undefined;
    idPrefix?: string | undefined;
    panelId?: string | undefined;
    class?: string;
    children?: Snippet;
  }

  let {
    tabs,
    value,
    label,
    onSelect,
    size = "default",
    idPrefix,
    panelId,
    class: className,
    children,
  }: Props = $props();

  let track = $state<HTMLElement>();
  useTabIndicator(
    () => track,
    () => value,
  );

  function onKeydown(event: KeyboardEvent, index: number) {
    const count = tabs.length;
    const targets: Record<string, number> = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index - 1 + count) % count,
      Home: 0,
      End: count - 1,
    };
    const next = targets[event.key];
    const tab = next === undefined ? undefined : tabs[next];
    if (next === undefined || !tab) return;
    event.preventDefault();
    onSelect(tab.key);
    track?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }
</script>

<div
  class={cn(
    "flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border-subtle",
    className,
  )}
>
  <div
    bind:this={track}
    role="tablist"
    aria-label={label}
    class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
  >
    {#each tabs as tab, index (tab.key)}
      {@const isActive = tab.key === value}
      <button
        type="button"
        role="tab"
        id={idPrefix ? `${idPrefix}-${tab.key}` : undefined}
        aria-selected={isActive}
        aria-controls={panelId}
        tabindex={isActive ? 0 : -1}
        data-tour={tab.tour}
        onclick={() => onSelect(tab.key)}
        onkeydown={(event) => onKeydown(event, index)}
        class={cn(
          "relative -mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 border-transparent font-medium transition-colors focus-visible:-outline-offset-2 duration-fast ease-out-soft",
          size === "dense" ? "px-3 py-2 text-caption" : "px-5 py-3.5 text-body-sm",
          isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span>{tab.label}</span>
        {#if tab.count !== undefined}
          <span class="text-caption tabular-nums text-muted-foreground">{tab.count}</span>
        {/if}
        {#if isActive}
          <span
            data-tab-indicator
            aria-hidden="true"
            class="pointer-events-none absolute inset-x-0 -bottom-0.5 h-0.5 bg-primary"
          ></span>
        {/if}
      </button>
    {/each}
  </div>
  {@render children?.()}
</div>
