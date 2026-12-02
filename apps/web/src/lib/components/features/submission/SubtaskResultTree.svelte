<script lang="ts">
  import type { SubtaskResultItem } from "@nojv/core";
  import { ChevronRight } from "@lucide/svelte";
  import { slide } from "svelte/transition";
  import { Badge } from "#lib/components/primitives/ui/badge/index.js";
  import { verdictBadgeVariant, formatVerdictLabel } from "#lib/utils/verdict-style.js";
  import { m } from "#lib/paraglide/messages.js";
  import { formatMemoryKb } from "#lib/utils/judge-output.js";

  interface Props {
    subtaskResults: SubtaskResultItem[];
    showScore?: boolean;
  }

  let { subtaskResults, showScore = true }: Props = $props();

  let expanded = $state<Record<number, boolean>>({});

  let prefersReducedMotion = $state(false);
  $effect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    prefersReducedMotion = mq.matches;
    const handler = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  });

  function earnedOf(s: SubtaskResultItem): number {
    return Math.round(s.rawScore ?? (s.passed ? s.weight : 0));
  }

  type SubtaskState = "full" | "partial" | "zero";
  function stateOf(s: SubtaskResultItem): SubtaskState {
    if (s.weight === 0) return s.passed ? "full" : "zero";
    const earned = earnedOf(s);
    if (earned >= s.weight) return "full";
    return earned > 0 ? "partial" : "zero";
  }

  const totalWeight = $derived(subtaskResults.reduce((sum, s) => sum + s.weight, 0));
  const earnedWeight = $derived(subtaskResults.reduce((sum, s) => sum + earnedOf(s), 0));
</script>

<div class="space-y-3">
  {#if showScore}
    <div class="flex items-center justify-end">
      <span
        data-testid="subtask-score"
        class="text-body-lg font-bold tabular-nums {earnedWeight === totalWeight
          ? 'text-success'
          : earnedWeight > 0
            ? 'text-warning'
            : 'text-destructive'}"
      >
        {earnedWeight}/{totalWeight}
      </span>
    </div>
  {/if}

  {#each subtaskResults as subtask, index (`subtask-${subtask.testcaseSetId}`)}
    {@const isExpanded = expanded[index] ?? true}
    {@const state = stateOf(subtask)}
    {@const earned = earnedOf(subtask)}
    <div
      class="rounded-md border {state === 'full'
        ? 'border-success/30 bg-success/5'
        : state === 'partial'
          ? 'border-warning/30 bg-warning/5'
          : 'border-destructive/30 bg-destructive/5'}"
    >
      <button
        class="flex w-full items-center gap-2 px-3 py-2 text-left text-body-sm"
        onclick={() => (expanded[index] = !isExpanded)}
        aria-expanded={isExpanded}
        aria-controls={`subtask-panel-${index}`}
        type="button"
      >
        <ChevronRight
          class="size-3.5 shrink-0 text-muted-foreground transition-transform duration-fast ease-out-soft {isExpanded
            ? 'rotate-90'
            : ''}"
          aria-hidden="true"
        />
        <span
          class="font-semibold {state === 'full'
            ? 'text-success'
            : state === 'partial'
              ? 'text-warning'
              : 'text-destructive'}"
        >
          #subtask{index + 1}
        </span>
        <span class="text-caption text-muted-foreground tabular-nums">
          ({earned}/{subtask.weight} pts)
        </span>
        <span
          class="ml-auto rounded-full px-2 py-0.5 text-caption font-medium {state === 'full'
            ? 'bg-success/15 text-success'
            : state === 'partial'
              ? 'bg-warning/15 text-warning'
              : 'bg-destructive/15 text-destructive'}"
        >
          {state === "full"
            ? m.subtask_passed()
            : state === "partial"
              ? m.subtask_partial()
              : m.subtask_failed()}
        </span>
      </button>

      {#if isExpanded && subtask.cases.length > 0}
        <div
          id={`subtask-panel-${index}`}
          transition:slide={{ duration: prefersReducedMotion ? 0 : 200 }}
          class="border-t {state === 'full'
            ? 'border-success/30'
            : state === 'partial'
              ? 'border-warning/30'
              : 'border-destructive/30'} px-3 py-2"
        >
          <div class="space-y-1">
            {#each subtask.cases as caseResult, ci (`case-${ci}-${caseResult.testcaseId ?? caseResult.index}`)}
              {@const isLast = ci === subtask.cases.length - 1}
              <div class="flex items-center gap-2 text-caption">
                <span class="text-muted-foreground">{isLast ? "└─" : "├─"}</span>
                <span class="w-12 tabular-nums text-muted-foreground">
                  {m.subtask_caseLabel({ ordinal: caseResult.index })}
                </span>
                <Badge
                  variant={verdictBadgeVariant(caseResult.verdict)}
                  size="xs"
                  title={formatVerdictLabel(caseResult.verdict)}
                >
                  {caseResult.verdict}
                </Badge>
                <span class="tabular-nums text-muted-foreground">
                  {String(caseResult.timeMs)}ms
                </span>
                {#if caseResult.memoryKb != null}
                  <span class="tabular-nums text-muted-foreground">
                    {formatMemoryKb(caseResult.memoryKb)}
                  </span>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {/each}
</div>
