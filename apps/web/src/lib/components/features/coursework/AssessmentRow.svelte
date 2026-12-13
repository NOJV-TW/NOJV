<script lang="ts">
  import type { Snippet } from "svelte";
  import { CalendarCheck2, CalendarClock, ChevronRight, Pencil, Radio } from "@lucide/svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { cn } from "#lib/utils/css.js";
  import { formatDateTimeCompact } from "#lib/utils/datetime.js";
  import { typeAccentVar } from "./type-accent.js";
  import type { CourseworkKind } from "./StatusPill.svelte";

  interface Props {
    href: string;
    kind: CourseworkKind;
    typeLabel: string;
    context?: string | undefined;
    title: string;
    status: string;
    startsAt?: string | null;
    endsAt?: string | null;
    timing?: Snippet;
    timingLabel?: string | undefined;
    foot?: Snippet;
    footLabel?: string | undefined;
    showStatusIcon?: boolean;
    class?: string;
  }

  let {
    href,
    kind,
    typeLabel,
    context,
    title,
    status,
    startsAt,
    endsAt,
    timing,
    timingLabel,
    foot,
    footLabel,
    showStatusIcon = true,
    class: className,
  }: Props = $props();

  const accent = $derived(typeAccentVar(kind));

  function statusLabel(): string {
    if (status === "draft") return m.statusPill_exam_draft();
    if (kind === "contest") {
      if (status === "live") return "LIVE";
      if (status === "upcoming") return m.statusPill_contest_upcoming();
      return m.statusPill_contest_ended();
    }
    if (kind === "exam") {
      if (status === "open") return m.statusPill_exam_open();
      if (status === "ended") return m.statusPill_exam_ended();
      if (status === "scheduled") return m.statusPill_exam_scheduled();
      return status === "submitted"
        ? m.statusPill_exam_submitted()
        : status === "in_progress"
          ? m.statusPill_exam_inProgress()
          : m.statusPill_exam_draft();
    }
    if (status === "closed") return m.statusPill_assignment_closed();
    if (status === "in_progress") return m.statusPill_assignment_inProgress();
    if (status === "submitted") return m.statusPill_assignment_submitted();
    return status === "not_started"
      ? m.statusPill_assignment_notStarted()
      : m.statusPill_exam_draft();
  }
</script>

<a
  {href}
  class={cn(
    "group hover-lift @container relative flex items-center gap-2 overflow-hidden rounded-md px-4 py-3 text-foreground no-underline",
    "shadow-rest",
    status === "draft"
      ? "border border-dashed border-border-strong bg-[color:var(--color-panel)]"
      : "glass",
    className,
  )}
>
  {#if status !== "draft"}
    <span
      class="pointer-events-none absolute inset-y-0 left-0 w-1.5"
      style="background: {accent};"
      aria-hidden="true"
    ></span>
  {/if}

  {#if showStatusIcon}
    <div class="shrink-0 self-start @sm:self-center">
      <Tooltip content={statusLabel()}>
        {#snippet child({ props })}
          <span {...props} tabindex="-1" class="inline-flex size-6 items-center justify-center">
            {#if status === "live" || status === "in_progress" || status === "open"}
              <Radio class="size-5 text-primary" aria-label={statusLabel()} />
            {:else if status === "ended" || status === "closed" || status === "submitted"}
              <CalendarCheck2 class="size-5 text-muted-foreground" aria-label={statusLabel()} />
            {:else if status === "draft"}
              <Pencil class="size-5 text-muted-foreground" aria-label={statusLabel()} />
            {:else}
              <CalendarClock class="size-5 text-primary" aria-label={statusLabel()} />
            {/if}
          </span>
        {/snippet}
      </Tooltip>
    </div>
  {:else}
    <span class="sr-only">{statusLabel()}</span>
  {/if}

  <div class="flex min-w-0 flex-1 flex-col gap-2 @lg:flex-row @lg:items-center @lg:gap-4">
    <div class="min-w-0 flex-1 space-y-1">
      <div class="font-semibold leading-snug wrap-anywhere">{title}</div>
      <div class="text-caption text-muted-foreground wrap-anywhere">
        {typeLabel}{context ? ` · ${context}` : ""}
      </div>
      {#if startsAt || endsAt}
        <div
          class="flex flex-wrap items-center gap-x-1.5 text-caption tabular-nums text-muted-foreground"
        >
          {#if startsAt}
            <time datetime={startsAt} class="whitespace-nowrap">
              <span class:sr-only={!!endsAt}>{m.assessmentRow_start()}</span>
              {formatDateTimeCompact(startsAt)}
            </time>
          {/if}
          {#if startsAt && endsAt}
            <span aria-hidden="true">–</span>
          {/if}
          {#if endsAt}
            <time datetime={endsAt} class="whitespace-nowrap">
              <span class:sr-only={!!startsAt}>{m.assessmentRow_end()}</span>
              {formatDateTimeCompact(endsAt)}
            </time>
          {/if}
        </div>
      {/if}
    </div>

    {#if timing || foot}
      <div
        class="flex flex-wrap items-end justify-between gap-x-5 gap-y-1 @lg:justify-end @lg:text-right"
      >
        {#if timing}
          <div>
            {#if timingLabel}
              <div class="text-caption text-muted-foreground">{timingLabel}</div>
            {/if}
            <div class="font-semibold tabular-nums">{@render timing()}</div>
          </div>
        {/if}
        {#if foot}
          <div class="text-right @lg:min-w-16">
            {#if footLabel}
              <div class="text-caption text-muted-foreground">{footLabel}</div>
            {/if}
            <div class="font-semibold tabular-nums">{@render foot()}</div>
          </div>
        {/if}
      </div>
    {/if}
  </div>
  <ChevronRight
    class="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
    aria-hidden="true"
  />
</a>
