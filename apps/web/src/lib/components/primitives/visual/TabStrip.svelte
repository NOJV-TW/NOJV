<script lang="ts" module>
  export interface TabStripItem {
    value: string;
    label: string;
    href?: string | undefined;
    tour?: string | undefined;
  }
</script>

<script lang="ts">
  import { cn } from "#lib/utils/css.js";
  import { useTabIndicator } from "./tab-indicator.svelte.js";

  interface Props {
    tabs: TabStripItem[];
    activeTabValue: string;
    onChange?: ((value: string) => void) | undefined;
  }

  let { tabs, activeTabValue, onChange }: Props = $props();

  let track = $state<HTMLElement>();
  useTabIndicator(
    () => track,
    () => activeTabValue,
  );
</script>

{#snippet indicator()}
  <span
    data-tab-indicator
    aria-hidden="true"
    class="absolute inset-0 -z-10 rounded-full bg-primary"
  ></span>
{/snippet}

<div
  bind:this={track}
  class="relative isolate inline-flex rounded-full p-1 text-caption font-medium"
  style="background: var(--panel-strong); border: 1px solid var(--border-subtle);"
>
  {#each tabs as t (t.value)}
    {@const isActive = activeTabValue === t.value}
    {@const itemClass = cn(
      "focus-ring relative rounded-full px-3 py-1.5 transition-colors duration-fast ease-out-soft",
      isActive ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
    )}
    {#if t.href}
      <a
        href={t.href}
        class={itemClass}
        aria-current={isActive ? "page" : undefined}
        data-tour={t.tour}
      >
        {t.label}
        {#if isActive}{@render indicator()}{/if}
      </a>
    {:else}
      <button
        type="button"
        class={itemClass}
        data-tour={t.tour}
        onclick={() => onChange?.(t.value)}
      >
        {t.label}
        {#if isActive}{@render indicator()}{/if}
      </button>
    {/if}
  {/each}
</div>
