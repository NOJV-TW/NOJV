<script lang="ts">
  import { fade, fly } from "svelte/transition";
  import { duration, easeOutSoft, motion } from "#lib/utils/motion.js";
  import { Dialog } from "bits-ui";

  import { m } from "#lib/paraglide/messages.js";
  import type { ProblemSolveSibling } from "../views/ProblemSolveView.svelte";

  interface Props {
    siblings: ProblemSolveSibling[];
    solvedCount: number;
  }

  let { siblings, solvedCount }: Props = $props();

  let open = $state(false);

  function rowClass(s: ProblemSolveSibling): string {
    if (s.isActive) return "border-primary bg-card shadow-rest";
    if (
      s.bestScore !== undefined &&
      (s.rawBestScore ?? s.bestScore) >= (s.rawMaxScore ?? s.maxScore)
    ) {
      return "border-transparent hover:border-success/30 hover:bg-success/5";
    }
    if (s.bestScore !== undefined && (s.rawBestScore ?? s.bestScore) > 0) {
      return "border-transparent hover:border-destructive/30 hover:bg-destructive/5";
    }
    return "border-transparent hover:bg-muted";
  }

  function miniChipClass(s: ProblemSolveSibling): string {
    if (s.isActive) return "bg-primary text-primary-foreground ring-1 ring-primary";
    if (
      s.bestScore !== undefined &&
      (s.rawBestScore ?? s.bestScore) >= (s.rawMaxScore ?? s.maxScore)
    ) {
      return "bg-success/20 text-success hover:bg-success/30";
    }
    if (s.bestScore !== undefined && (s.rawBestScore ?? s.bestScore) > 0) {
      return "bg-destructive/20 text-destructive hover:bg-destructive/30";
    }
    return "bg-muted text-muted-foreground hover:bg-accent";
  }

  function chipClass(s: ProblemSolveSibling): string {
    if (s.isActive) return "bg-primary text-primary-foreground";
    if (
      s.bestScore !== undefined &&
      (s.rawBestScore ?? s.bestScore) >= (s.rawMaxScore ?? s.maxScore)
    ) {
      return "bg-success/15 text-success";
    }
    if (s.bestScore !== undefined && (s.rawBestScore ?? s.bestScore) > 0) {
      return "bg-destructive/15 text-destructive";
    }
    return "bg-muted text-muted-foreground";
  }

  function scoreClass(s: ProblemSolveSibling): string {
    if (s.bestScore === undefined) return "text-muted-foreground";
    if ((s.rawBestScore ?? s.bestScore) >= (s.rawMaxScore ?? s.maxScore)) return "text-success";
    if ((s.rawBestScore ?? s.bestScore) > 0) return "text-destructive";
    return "text-muted-foreground";
  }

  function formatScore(s: ProblemSolveSibling): string {
    if (s.bestScore === undefined) return "—";
    if ((s.rawBestScore ?? s.bestScore) >= (s.rawMaxScore ?? s.maxScore))
      return String(s.maxScore);
    return `${String(s.bestScore)}/${String(s.maxScore)}`;
  }
</script>

<Dialog.Root bind:open>
  <div
    class="absolute inset-y-0 left-0 z-20 flex w-6 flex-col items-center border-r border-border-subtle bg-[color:var(--color-panel)] py-2"
  >
    <Dialog.Trigger
      class="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-muted hover:text-foreground"
      aria-label={m.problemSwitcher_triggerLabel()}
    >
      <span
        aria-hidden="true"
        class="text-caption transition-transform duration-fast ease-out-soft {open
          ? 'rotate-180'
          : ''}"
      >
        ▶
      </span>
    </Dialog.Trigger>
    <nav
      class="mt-2 flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto"
      aria-label={m.problemSwitcher_drawerHeading()}
    >
      {#each siblings as sibling (sibling.id)}
        <a
          href={sibling.href}
          title="{sibling.letter} · {sibling.title}"
          aria-current={sibling.isActive ? "page" : undefined}
          class="grid size-5 shrink-0 place-items-center rounded-sm text-[length:0.625rem] font-semibold leading-none transition-colors duration-fast ease-out-soft {miniChipClass(
            sibling,
          )}"
        >
          {sibling.letter}
        </a>
      {/each}
    </nav>
  </div>

  <Dialog.Portal disabled>
    <Dialog.Overlay forceMount>
      {#snippet child({ props, open: visible })}
        {#if visible}
          <div
            {...props}
            class="absolute inset-0 z-20 bg-background/40 backdrop-blur-[1px]"
            transition:fade={{ duration: duration.fast }}
          ></div>
        {/if}
      {/snippet}
    </Dialog.Overlay>
    <Dialog.Content
      forceMount
      preventScroll={false}
      preventBodyPointerEvents={false}
      aria-label={m.problemSwitcher_drawerHeading()}
    >
      {#snippet child({ props, open: visible })}
        {#if visible}
          <div
            {...props}
            class="absolute inset-y-0 left-6 z-30 flex w-60 flex-col overflow-hidden border-r border-border bg-card shadow-rest"
            transition:fly={{ x: -240, duration: motion(duration.normal), easing: easeOutSoft }}
          >
            <header
              class="flex shrink-0 items-center justify-between border-b border-border-subtle px-4 py-3"
            >
              <span
                class="text-caption font-semibold uppercase tracking-wider text-muted-foreground"
              >
                {m.problemSwitcher_drawerHeading()}
              </span>
              <span class="font-mono text-caption tabular-nums text-muted-foreground">
                {m.problemSwitcher_progress({ solved: solvedCount, total: siblings.length })}
              </span>
            </header>

            <nav class="flex-1 overflow-y-auto px-2 py-2">
              {#each siblings as sibling (sibling.id)}
                <a
                  class="mb-1 grid grid-cols-[auto_1fr_auto] items-center gap-2.5 rounded-md border px-3 py-2.5 transition-[background-color,border-color,box-shadow] duration-fast ease-out-soft {rowClass(
                    sibling,
                  )}"
                  href={sibling.href}
                  aria-current={sibling.isActive ? "page" : undefined}
                  onclick={() => (open = false)}
                >
                  <span
                    class="flex size-6 items-center justify-center rounded-sm text-caption font-medium {chipClass(
                      sibling,
                    )}"
                  >
                    {sibling.letter}
                  </span>
                  <span class="truncate text-body-sm font-medium leading-tight text-foreground">
                    {sibling.title}
                  </span>
                  <span class="font-mono text-caption tabular-nums {scoreClass(sibling)}">
                    {formatScore(sibling)}
                  </span>
                </a>
              {/each}
            </nav>
          </div>
        {/if}
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
