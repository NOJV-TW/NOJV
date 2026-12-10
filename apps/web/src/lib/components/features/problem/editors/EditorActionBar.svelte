<script lang="ts">
  import Check from "@lucide/svelte/icons/check";
  import { serverNow } from "#lib/utils/datetime.js";
  import { m } from "#lib/paraglide/messages.js";

  interface Props {
    isRunning: boolean;
    toolchainPercent?: number | null | undefined;
    preparingLabel?: string | null | undefined;
    isSubmitting: boolean;
    hasSubmittableSource: boolean;
    availableLanguageCount: number;
    attemptsExhausted?: boolean;
    draftEnabled?: boolean;
    isDirty?: boolean;
    saveFailed?: boolean | undefined;
    lastSavedAt?: number | null;
    cooldownUntil?: number | null;
    testDisabledReason?: string | null | undefined;
    onRun: () => void;
    onSubmit: () => void;
  }

  let {
    isRunning,
    toolchainPercent = null,
    preparingLabel = null,
    isSubmitting,
    hasSubmittableSource,
    availableLanguageCount,
    attemptsExhausted = false,
    draftEnabled = false,
    isDirty = false,
    saveFailed = false,
    lastSavedAt = null,
    cooldownUntil = null,
    testDisabledReason = null,
    onRun,
    onSubmit,
  }: Props = $props();

  const uid = $props.id();

  let disabled = $derived(availableLanguageCount === 0 || !hasSubmittableSource);

  let now = $state(serverNow());
  let cooldownRemaining = $derived(
    cooldownUntil != null ? Math.max(0, Math.ceil((cooldownUntil - now) / 1000)) : 0,
  );

  $effect(() => {
    const until = cooldownUntil;
    if (until == null || until <= serverNow()) return;
    now = serverNow();
    const id = setInterval(() => {
      now = serverNow();
      if (until <= now) clearInterval(id);
    }, 250);
    return () => clearInterval(id);
  });

  let testReason = $derived(
    testDisabledReason ?? (!hasSubmittableSource ? m.editor_emptySourceTooltip() : null),
  );
  let submitReason = $derived(
    attemptsExhausted
      ? m.editor_attemptsExhaustedTooltip()
      : !hasSubmittableSource
        ? m.editor_emptySourceTooltip()
        : cooldownRemaining > 0
          ? m.editor_submitCooldownTooltip()
          : null,
  );
  let showSubmitReason = $derived(submitReason !== null && submitReason !== testReason);
</script>

<div
  data-tour="problem-actions"
  class="flex items-center justify-between gap-3 border-t border-border-subtle bg-muted/40 px-4 py-1"
>
  <div class="flex shrink-0 items-center gap-2">
    {#if draftEnabled}
      {#if saveFailed}
        <span class="flex items-center gap-1.5 text-caption font-medium text-warning">
          <span class="inline-block size-1.5 rounded-full bg-warning"></span>
          {m.draft_unsaved()}
        </span>
      {:else if isDirty}
        <span class="text-caption font-medium text-muted-foreground">{m.draft_saving()}</span>
      {:else if lastSavedAt != null}
        <span class="flex items-center gap-1 text-caption font-medium text-muted-foreground">
          <Check class="size-3.5 text-success" aria-hidden="true" />
          {m.draft_saved()}
        </span>
      {/if}
    {/if}
  </div>
  <div class="flex min-w-0 items-center justify-end gap-2">
    <p
      role="status"
      class="flex min-w-0 flex-wrap justify-end gap-x-3 text-right text-caption leading-snug text-muted-foreground"
    >
      {#if testReason !== null}
        <span id={`${uid}-test-reason`}>{testReason}</span>
      {/if}
      {#if showSubmitReason}
        <span id={`${uid}-submit-reason`}>{submitReason}</span>
      {/if}
    </p>
    <button
      class="h-8 shrink-0 rounded-full border border-border px-3 text-body-sm font-medium text-foreground transition-[transform,box-shadow,background-color] duration-fast ease-out-soft hover:-translate-y-0.5 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
      disabled={isRunning || disabled || testDisabledReason !== null}
      aria-busy={isRunning || toolchainPercent !== null || preparingLabel !== null}
      aria-describedby={testReason !== null ? `${uid}-test-reason` : undefined}
      onclick={onRun}
      type="button"
    >
      {#if isRunning}
        {m.editor_running()}
      {:else if toolchainPercent !== null}
        {m.editor_toolchainDownloading({ percent: toolchainPercent })}
      {:else if preparingLabel !== null}
        {preparingLabel}
      {:else}
        {m.editor_run()}
      {/if}
    </button>
    <button
      class="h-8 shrink-0 rounded-full bg-success px-3 text-body-sm font-semibold text-primary-foreground transition-[transform,box-shadow,background-color] duration-fast ease-out-soft hover:-translate-y-0.5 hover:bg-success/90 disabled:cursor-not-allowed disabled:opacity-60"
      disabled={isSubmitting || disabled || attemptsExhausted || cooldownRemaining > 0}
      aria-busy={isSubmitting}
      aria-describedby={submitReason === null
        ? undefined
        : showSubmitReason
          ? `${uid}-submit-reason`
          : `${uid}-test-reason`}
      onclick={onSubmit}
      type="button"
    >
      {#if isSubmitting}
        <span
          class="mr-1.5 inline-block size-3 animate-spin rounded-full border-2 border-current/40 border-t-current align-[-2px]"
          aria-hidden="true"
        ></span>
      {/if}
      {#if cooldownRemaining > 0}
        {m.editor_submitCooldown({ seconds: cooldownRemaining })}
      {:else if isSubmitting}
        {m.editor_submitting()}
      {:else}
        {m.editor_submitButton()}
      {/if}
    </button>
  </div>
</div>
