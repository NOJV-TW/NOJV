<script lang="ts">
  import type { LatePenaltyRule } from "@nojv/core";
  import { m } from "#lib/paraglide/messages.js";

  let {
    dueAt,
    finalAt,
    latePenalty,
  }: {
    dueAt: string | null;
    finalAt: string | null;
    latePenalty: LatePenaltyRule | null;
  } = $props();
  const allowsLate = $derived(!!dueAt && !!finalAt && new Date(finalAt) > new Date(dueAt));
</script>

{#if allowsLate}
  {#if latePenalty?.type === "flat_late_penalty"}{m.lateSubmission_flatSummary({
      pct: latePenalty.penaltyPct,
    })}
  {:else if latePenalty?.type === "daily_late_penalty"}{m.lateSubmission_dailySummary({
      pct: latePenalty.perDayPct,
    })}
  {:else}{m.lateSubmission_noPenalty()}{/if}
{/if}
