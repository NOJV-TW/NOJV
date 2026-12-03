<script lang="ts">
  import { onMount } from "svelte";
  import type { Snippet } from "svelte";
  import { cn } from "#lib/utils/css.js";
  import { formatDateTimeCompact, serverNow } from "#lib/utils/datetime.js";

  interface Props {
    startIso: string;
    endIso: string;
    startLabel: string;
    endLabel: string;
    finalIso?: string | null | undefined;
    finalLabel?: string | undefined;
    finalNote?: Snippet | undefined;
    spanNote?: string | undefined;
    inactive?: boolean | undefined;
    accent?: string;
  }

  let {
    startIso,
    endIso,
    startLabel,
    endLabel,
    finalIso,
    finalLabel,
    finalNote,
    spanNote,
    inactive = false,
    accent = "var(--primary)",
  }: Props = $props();

  let now = $state(serverNow());
  onMount(() => {
    const id = setInterval(() => {
      now = serverNow();
    }, 1000);
    return () => clearInterval(id);
  });

  const tone = $derived(inactive ? "var(--muted-foreground)" : accent);

  const points = $derived(
    [
      { iso: startIso, label: startLabel },
      { iso: endIso, label: endLabel },
      ...(finalIso && finalLabel ? [{ iso: finalIso, label: finalLabel }] : []),
    ].map((point) => ({ ...point, at: new Date(point.iso).getTime() })),
  );

  function progress(from: number, to: number): number {
    if (inactive || to <= from) return 0;
    return Math.min(1, Math.max(0, (now - from) / (to - from)));
  }
</script>

<div class="flex h-full flex-col sm:min-w-[12rem]">
  <div class="flex flex-1 flex-col">
    {#each points as point, index (point.label)}
      {@const next = points[index + 1]}
      {@const reached = !inactive && now >= point.at}
      {@const done = next ? progress(point.at, next.at) : 0}
      <div class={cn("flex gap-3", next && "flex-1")}>
        <div class="flex flex-col items-center self-stretch" aria-hidden="true">
          <span
            class="mt-1 size-2.5 shrink-0 rounded-full border-2"
            style="border-color: {tone}; {reached ? `background: ${tone};` : ''}"
          ></span>
          {#if next}
            <span class="relative my-1.5 min-h-16 w-0.5 flex-1">
              <span
                class={cn(
                  "absolute inset-y-0 left-1/2 -translate-x-1/2",
                  index === 0 ? "w-px" : "w-0 border-l border-dashed",
                )}
                style={index === 0
                  ? `background: color-mix(in oklab, ${tone} 30%, transparent);`
                  : `border-color: color-mix(in oklab, ${tone} 50%, transparent);`}
              ></span>
              <span
                class="absolute inset-x-0 top-0 rounded-full"
                style="height: {done * 100}%; background: {tone};"
              ></span>
              {#if done > 0 && done < 1}
                <span
                  class="absolute left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style="top: {done * 100}%; background: {tone};"
                >
                  <span
                    class="absolute inset-0 rounded-full motion-safe:animate-ping"
                    style="background: {tone};"
                  ></span>
                </span>
              {/if}
            </span>
          {/if}
        </div>
        <div class={cn(next && "flex flex-col pb-5")}>
          <div class="font-mono text-micro uppercase tracking-wider text-muted-foreground">
            {point.label}
          </div>
          <div class="mt-0.5 font-mono text-body-sm tabular-nums text-foreground">
            {formatDateTimeCompact(point.iso)}
          </div>
          {#if index === 0 && next && spanNote}
            <div class="my-auto py-2 text-caption tabular-nums text-muted-foreground">
              {spanNote}
            </div>
          {/if}
          {#if !next && points.length > 2 && finalNote}
            <div class="mt-1.5 max-w-[11rem] text-micro leading-snug text-muted-foreground">
              {@render finalNote()}
            </div>
          {/if}
        </div>
      </div>
    {/each}
  </div>
</div>
