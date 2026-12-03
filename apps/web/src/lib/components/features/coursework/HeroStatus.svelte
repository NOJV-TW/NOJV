<script lang="ts">
  import type { Snippet } from "svelte";
  import { m } from "#lib/paraglide/messages.js";

  interface Props {
    clockLabel?: string | undefined;
    clock: Snippet;
    score?: number | null | undefined;
    total?: number | undefined;
    facts?: { label: string; value: string }[] | undefined;
  }

  let { clockLabel, clock, score, total, facts = [] }: Props = $props();
</script>

<div>
  <div class="flex flex-wrap items-start gap-x-20 gap-y-5">
    <div>
      {#if clockLabel}
        <div class="eyebrow text-muted-foreground">{clockLabel}</div>
      {:else}
        <div class="eyebrow" aria-hidden="true">&nbsp;</div>
      {/if}
      <div class="mt-1.5 flex h-8 items-end">
        <span class="text-title font-semibold leading-none tabular-nums">
          {@render clock()}
        </span>
      </div>
    </div>
    {#if total !== undefined}
      <div>
        <div class="eyebrow text-muted-foreground">{m.courseOverview_scoreCaption()}</div>
        <div class="mt-1.5 flex h-8 items-end">
          <span class="font-mono text-title font-semibold leading-none tabular-nums">
            {score ?? "–"}<span class="text-muted-foreground">/{total}</span>
          </span>
        </div>
      </div>
    {/if}
  </div>
  {#if facts.length > 0}
    <div class="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-caption text-muted-foreground">
      {#each facts as fact (fact.label)}
        <span>{fact.label}<span class="ml-2 text-foreground">{fact.value}</span></span>
      {/each}
    </div>
  {/if}
</div>
