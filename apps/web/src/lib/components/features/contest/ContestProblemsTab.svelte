<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { ListChecks, Lock, RotateCcw } from "@lucide/svelte";
  import type { ContestScoringMode } from "@nojv/core";
  import { m } from "#lib/paraglide/messages.js";
  import { contestModeUsesPoints } from "#lib/utils/contest-scoring.js";
  import { problemLetter } from "#lib/components/features/contest/format.js";
  import RejudgeDialog from "#lib/components/features/problem/admin/RejudgeDialog.svelte";
  import GlassPanel from "#lib/components/primitives/visual/GlassPanel.svelte";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import EmptyState from "#lib/components/primitives/ui/EmptyState.svelte";

  interface ProblemSummary {
    id: string;
    ordinal: number;
    points: number;
    title: string;
  }

  interface Props {
    problems: ProblemSummary[] | null;
    problemsHidden: boolean;
    contestId: string;
    scoringMode: ContestScoringMode;
    isLive: boolean;
    isPast: boolean;
    isManager: boolean;
  }

  let { problems, problemsHidden, contestId, scoringMode, isLive, isPast, isManager }: Props =
    $props();

  const showPoints = $derived(contestModeUsesPoints(scoringMode));
  let rejudgeProblemId = $state<string | null>(null);

  function closeRejudgeDialog(open: boolean) {
    if (!open) rejudgeProblemId = null;
  }
</script>

<GlassPanel class="overflow-hidden">
  <div
    class="flex items-center justify-between px-6 py-4 border-b"
    style="border-color: var(--border-subtle);"
  >
    <h2 class="text-title font-semibold">{m.contestDetail_problemsHeading()}</h2>
    <div class="text-caption text-muted-foreground">
      {#if problemsHidden || problems === null}
        {m.contestDetail_problemsLockedHint()}
      {:else}
        {m.contestDetail_problemsMeta({
          count: problems.length,
          note: isPast
            ? m.contestDetail_problemsOrderNote()
            : m.contestDetail_problemsUnlockOnStart(),
        })}
      {/if}
    </div>
  </div>

  <div class="divide-y" style="border-color: var(--border-subtle);">
    {#if problemsHidden || problems === null}
      <EmptyState
        icon={Lock}
        title={m.contestDetail_problemsLockedTitle()}
        description={m.contestDetail_problemsLockedBody()}
      />
    {:else if problems.length === 0}
      <EmptyState
        icon={ListChecks}
        title={m.contestDetail_problemsEmptyTitle()}
        description={m.contestDetail_problemsEmptyBody()}
      />
    {:else}
      {#each problems as p (p.id)}
        {@const enterHref =
          isLive || isManager
            ? `/contests/${contestId}/problems/${p.id}`
            : isPast
              ? `/problems/${p.id}`
              : null}
        <div
          class="grid grid-cols-[60px_1fr_auto] items-center gap-4 px-6 py-3.5 transition-colors {enterHref
            ? ''
            : 'pointer-events-none opacity-60'} {isManager
            ? 'sm:grid-cols-[60px_1fr_auto_auto]'
            : ''} hover:bg-muted/40"
        >
          <a
            href={enterHref ?? "#"}
            class="contents no-underline"
            tabindex={enterHref ? 0 : -1}
            aria-disabled={enterHref ? undefined : true}
          >
            <div class="font-mono text-body font-semibold text-muted-foreground">
              {problemLetter(p.ordinal)}
            </div>
            <div class="min-w-0">
              <div class="font-medium truncate">{p.title}</div>
              {#if showPoints}
                <div
                  class="mt-1 text-micro font-mono uppercase tracking-wider text-muted-foreground tabular-nums"
                >
                  {p.points} pts
                </div>
              {/if}
            </div>
            <span
              class="text-caption font-medium px-3 py-1.5 rounded-md border text-muted-foreground"
              style="border-color: var(--border-subtle); {enterHref ? '' : 'opacity: 0.5;'}"
            >
              {enterHref ? m.contestDetail_problemSolveCta() : "🔒"}
            </span>
          </a>
          {#if isManager}
            <Tooltip
              content={m.rejudge_problem_admin_button()}
              onclick={() => (rejudgeProblemId = p.id)}
            >
              {#snippet child({ props })}
                <Button
                  {...props}
                  variant="ghost"
                  size="icon"
                  type="button"
                  aria-label={m.rejudge_problem_admin_button()}
                  class="hover:bg-transparent"
                >
                  <RotateCcw class="size-4" aria-hidden="true" />
                </Button>
              {/snippet}
            </Tooltip>
          {/if}
        </div>
      {/each}
    {/if}
  </div>
</GlassPanel>

{#if rejudgeProblemId}
  <RejudgeDialog
    problemId={rejudgeProblemId}
    open={true}
    scope={{ type: "contest", id: contestId }}
    onOpenChange={closeRejudgeDialog}
  />
{/if}
