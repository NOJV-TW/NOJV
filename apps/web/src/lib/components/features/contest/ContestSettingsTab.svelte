<script lang="ts" module>
  import type { ContestSettingsForm } from "@nojv/core";

  export type { ContestSettingsForm };
  export type ContestLiveStatus = "draft" | "upcoming" | "running" | "ended";
</script>

<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { onMount } from "svelte";
  import { untrack } from "svelte";
  import type { problemDomain } from "@nojv/application";
  import GripVertical from "@lucide/svelte/icons/grip-vertical";
  import Plus from "@lucide/svelte/icons/plus";
  import type { SuperValidated } from "sveltekit-superforms";
  import { appSuperForm } from "#lib/utils/super-form.js";
  import Send from "@lucide/svelte/icons/send";
  import Trash2 from "@lucide/svelte/icons/trash-2";

  import { supportedLanguages, type Language } from "@nojv/core";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import ProblemSelectDialog, {
    type CandidateProblem,
  } from "#lib/components/features/problem/ProblemSelectDialog.svelte";
  import FormError from "#lib/components/primitives/ui/FormError.svelte";
  import FormField from "#lib/components/primitives/ui/FormField.svelte";
  import HelpTooltip from "#lib/components/primitives/ui/HelpTooltip.svelte";
  import {
    contestScoringOptions,
    contestScoringModeHelp,
    contestModeUsesPoints,
  } from "#lib/utils/contest-scoring.js";
  import { cn, inputClassName } from "#lib/utils/css.js";
  import {
    isoDateTimeToLocal,
    restoreDateTimeFields,
    serializeDateTimeFields,
  } from "#lib/utils/datetime-form.js";
  import { moveItem } from "#lib/utils/reorder.js";
  import { toggleArrayItem } from "#lib/utils/index.js";
  import { m } from "#lib/paraglide/messages.js";
  import { problemLetter } from "#lib/components/features/contest/format.js";
  import type { FormMessage } from "#lib/types/form-message.js";

  interface Props {
    form: SuperValidated<ContestSettingsForm, FormMessage>;
    liveStatus: ContestLiveStatus;
    initialSchedule: {
      startsAt: string;
      endsAt: string;
      frozenAt: string | null;
    };
    candidateProblems?: problemDomain.ProblemPickerGroups;
    cooldownFloorSec: number;
    class?: string;
  }

  let {
    form: formProp,
    liveStatus,
    initialSchedule,
    cooldownFloorSec,
    candidateProblems = { personalProblems: [], publicProblems: [] },
    class: className,
  }: Props = $props();

  const {
    form,
    errors,
    enhance,
    message: formMessage,
    submitting,
  } = appSuperForm<ContestSettingsForm>(
    untrack(() => formProp),
    {
      dataType: "json",
      resetForm: false,
      applyAction: "never",
      invalidateAll: true,
      onSubmit: ({ jsonData }) => {
        jsonData(
          serializeDateTimeFields($form, ["startsAt", "endsAt", "frozenAt"], {
            startsAt: initialSchedule.startsAt,
            endsAt: initialSchedule.endsAt,
            frozenAt: initialSchedule.frozenAt ?? "",
          }),
        );
      },
      onUpdate: ({ form }) => {
        form.data = restoreDateTimeFields(form.data, ["startsAt", "endsAt", "frozenAt"]);
      },
      onUpdated: ({ form: updatedForm }) => {
        if (!updatedForm.valid || updatedForm.message?.kind !== "success") return;
        form.update((data) => ({
          ...data,
          startsAt: isoDateTimeToLocal(initialSchedule.startsAt),
          endsAt: isoDateTimeToLocal(initialSchedule.endsAt),
          frozenAt: isoDateTimeToLocal(initialSchedule.frozenAt),
        }));
      },
    },
  );

  onMount(() => {
    $form.startsAt = isoDateTimeToLocal(initialSchedule.startsAt);
    $form.endsAt = isoDateTimeToLocal(initialSchedule.endsAt);
    $form.frozenAt = isoDateTimeToLocal(initialSchedule.frozenAt);
  });

  const fieldClass = cn(inputClassName, "mt-0");

  const isDraft = $derived(liveStatus === "draft");
  const isUpcoming = $derived(liveStatus === "upcoming");
  const isRunning = $derived(liveStatus === "running");
  const isEnded = $derived(liveStatus === "ended");

  let confirmingDelete = $state(false);
  let pickerOpen = $state(false);
  let draggedIndex = $state<number | null>(null);
  let dragOverIndex = $state<number | null>(null);

  const editableBasics = $derived(isDraft || isUpcoming);
  const editableScoring = $derived(isDraft || isUpcoming);
  const showPointsInput = $derived(contestModeUsesPoints($form.scoringMode));

  function toggleLanguage(lang: Language) {
    if (!editableScoring) return;
    $form.allowedLanguages = toggleArrayItem($form.allowedLanguages ?? [], lang);
  }

  const candidateProblemById = $derived(
    new Map(
      [...candidateProblems.publicProblems, ...candidateProblems.personalProblems].map(
        (problem) => [problem.id, problem],
      ),
    ),
  );

  function addProblems(problems: CandidateProblem[]) {
    const existing = new Set($form.problems.map((problem) => problem.problemId));
    $form.problems = [
      ...$form.problems,
      ...problems
        .filter((problem) => !existing.has(problem.id))
        .map((problem) => ({ problemId: problem.id, points: 100 })),
    ];
  }

  function removeProblem(index: number) {
    $form.problems = $form.problems.filter((_, i) => i !== index);
  }

  function reorderProblems(from: number, to: number) {
    $form.problems = moveItem($form.problems, from, to);
  }

  function handleDragStart(event: DragEvent, index: number) {
    if (!editableScoring) return;
    draggedIndex = index;
    event.dataTransfer?.setData("text/plain", String(index));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  }

  function handleDragOver(event: DragEvent, index: number) {
    if (draggedIndex === null || !editableScoring) return;
    event.preventDefault();
    dragOverIndex = draggedIndex === index ? null : index;
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  }

  function handleDrop(event: DragEvent, targetIndex: number) {
    event.preventDefault();
    const sourceIndex = draggedIndex ?? Number(event.dataTransfer?.getData("text/plain"));
    if (Number.isInteger(sourceIndex) && sourceIndex !== targetIndex) {
      reorderProblems(sourceIndex, targetIndex);
    }
    draggedIndex = null;
    dragOverIndex = null;
  }

  function handleDragEnd() {
    draggedIndex = null;
    dragOverIndex = null;
  }

  function handleHandleKeydown(event: KeyboardEvent, index: number) {
    if (!editableScoring) return;
    const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    const target = index + delta;
    if (delta === 0 || target < 0 || target >= $form.problems.length) return;
    event.preventDefault();
    reorderProblems(index, target);
  }

  function lockHint(): string | null {
    if (isRunning) return m.contestDetail_settingsLockHintRunning();
    if (isEnded) return m.contestDetail_settingsLockHintEnded();
    return null;
  }

  const lockMsg = $derived(lockHint());
</script>

<section data-slot="contest-settings-tab" class={cn("space-y-6", className)}>
  <header>
    <h2 class="text-title font-medium leading-tight">
      {m.contestDetail_settingsHeading()}
    </h2>
    {#if !lockMsg}
      <p class="mt-1 text-caption text-muted-foreground">
        {m.contestDetail_settingsHint()}
      </p>
    {/if}
  </header>

  {#if lockMsg}
    <div
      role="note"
      class="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-body-sm text-warning"
    >
      {lockMsg}
    </div>
  {/if}

  {#if $formMessage?.kind === "success"}
    <p class="text-body-sm text-success">{$formMessage.text}</p>
  {/if}

  <form method="POST" action="?/updateSettings" use:enhance class="space-y-5">
    <FormError message={$formMessage?.kind === "error" ? $formMessage.text : null} />

    <section
      class="rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-4 shadow-rest"
    >
      <h3 class="mb-4 text-title-sm font-medium">
        {m.contestDetail_settingsSectionBasic()}
      </h3>
      <div class="space-y-4">
        <FormField
          label={m.contestDetail_settingsTitleLabel()}
          for="contest-settings-title"
          error={$errors.title?.[0]}
        >
          <input
            id="contest-settings-title"
            class={fieldClass}
            type="text"
            bind:value={$form.title}
            disabled={!editableBasics}
            aria-invalid={$errors.title ? "true" : undefined}
            aria-describedby={$errors.title ? "contest-settings-title-error" : undefined}
          />
        </FormField>

        <FormField
          label={m.contestDetail_settingsSummaryLabel()}
          for="contest-settings-summary"
        >
          <textarea
            id="contest-settings-summary"
            class="{fieldClass} min-h-24 resize-y"
            bind:value={$form.summary}
            disabled={!editableBasics}></textarea>
        </FormField>

        <div class="grid gap-4 md:grid-cols-2">
          <FormField
            label={m.contestDetail_settingsStartsLabel()}
            for="contest-settings-starts"
            error={$errors.startsAt?.[0]}
          >
            <div class="flex items-center gap-2">
              <input
                id="contest-settings-starts"
                class={fieldClass}
                type="datetime-local"
                bind:value={$form.startsAt}
                disabled={!editableBasics}
                aria-invalid={$errors.startsAt ? "true" : undefined}
                aria-describedby={$errors.startsAt
                  ? "contest-settings-starts-error contest-settings-starts-tz"
                  : "contest-settings-starts-tz"}
              />
              <span
                id="contest-settings-starts-tz"
                class="shrink-0 text-caption text-muted-foreground"
              >
                {m.schedule_utcOffset()}
              </span>
            </div>
          </FormField>
          <FormField
            label={m.contestDetail_settingsEndsLabel()}
            for="contest-settings-ends"
            error={$errors.endsAt?.[0]}
          >
            <div class="flex items-center gap-2">
              <input
                id="contest-settings-ends"
                class={fieldClass}
                type="datetime-local"
                bind:value={$form.endsAt}
                disabled={!editableBasics && !isRunning}
                aria-invalid={$errors.endsAt ? "true" : undefined}
                aria-describedby={$errors.endsAt
                  ? "contest-settings-ends-error contest-settings-ends-tz"
                  : "contest-settings-ends-tz"}
              />
              <span
                id="contest-settings-ends-tz"
                class="shrink-0 text-caption text-muted-foreground"
              >
                {m.schedule_utcOffset()}
              </span>
            </div>
          </FormField>
        </div>
      </div>
    </section>

    <section
      class="rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-4 shadow-rest"
    >
      <h3 class="mb-4 text-title-sm font-medium">
        {m.contestDetail_settingsSectionScoring()}
      </h3>
      <div class="space-y-4">
        <div class="grid gap-4 md:grid-cols-2">
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center gap-1.5">
              <label class="text-body-sm font-medium" for="contest-settings-scoringMode">
                {m.contestDetail_settingsScoringModeLabel()}
              </label>
              <HelpTooltip text={contestScoringModeHelp()} nowrap />
            </div>
            <select
              id="contest-settings-scoringMode"
              class={fieldClass}
              bind:value={$form.scoringMode}
              disabled={!editableScoring}
            >
              {#each contestScoringOptions as opt (opt.value)}
                <option value={opt.value}>{opt.label()}</option>
              {/each}
            </select>
          </div>
          <FormField
            label={m.contestDetail_settingsScoreboardModeLabel()}
            for="contest-settings-scoreboardMode"
          >
            <select
              id="contest-settings-scoreboardMode"
              class={fieldClass}
              bind:value={$form.scoreboardMode}
              disabled={!editableScoring}
            >
              <option value="live">{m.contestDetail_scoreboardLive()}</option>
              <option value="frozen">{m.contestDetail_scoreboardFrozen()}</option>
              <option value="hidden">{m.contestDetail_scoreboardHidden()}</option>
            </select>
          </FormField>
        </div>

        <div>
          <div class="flex items-center justify-between gap-3">
            <div class="text-body-sm font-medium">{m.contestCreate_problemIds()}</div>
          </div>
          <div class="mt-2 space-y-2">
            {#each $form.problems as problem, i (i)}
              {@const selectedProblem = candidateProblemById.get(problem.problemId)}
              <div
                role="listitem"
                class="flex items-center gap-2 rounded-md border px-2 py-1 {dragOverIndex === i
                  ? 'border-primary bg-primary/5'
                  : 'border-transparent'}"
                ondragover={(event) => handleDragOver(event, i)}
                ondrop={(event) => handleDrop(event, i)}
              >
                <span
                  class="cursor-grab text-muted-foreground active:cursor-grabbing {editableScoring
                    ? ''
                    : 'cursor-not-allowed opacity-50'}"
                  draggable={editableScoring ? "true" : "false"}
                  role="button"
                  tabindex={editableScoring ? 0 : -1}
                  aria-label={m.common_dragToReorder()}
                  ondragstart={(event) => handleDragStart(event, i)}
                  ondragend={handleDragEnd}
                  onkeydown={(event) => handleHandleKeydown(event, i)}
                >
                  <GripVertical class="size-4" aria-hidden="true" />
                </span>
                <span
                  class="w-6 shrink-0 text-center font-mono text-sm font-semibold text-muted-foreground"
                >
                  {problemLetter(i + 1)}
                </span>
                <input type="hidden" bind:value={$form.problems[i]!.problemId} />
                <div class="min-w-0 flex-1">
                  <div class="truncate text-body-sm font-medium">
                    {selectedProblem?.title ?? problem.problemId}
                  </div>
                  <div class="mt-1 font-mono text-caption text-muted-foreground">
                    {problem.problemId}
                  </div>
                </div>
                {#if showPointsInput}
                  <input
                    class="{inputClassName} w-24 shrink-0"
                    type="number"
                    min="1"
                    step="1"
                    bind:value={$form.problems[i]!.points}
                    disabled={!editableScoring}
                    aria-label={m.contestCreate_problemPointsLabel()}
                  />
                {/if}
                <Tooltip
                  content={m.contestCreate_problemRemove()}
                  onclick={() => removeProblem(i)}
                >
                  {#snippet child({ props })}
                    <Button
                      {...props}
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="hover:bg-transparent"
                      disabled={!editableScoring || $form.problems.length <= 1}
                      aria-label={m.contestCreate_problemRemove()}
                    >
                      <Trash2 aria-hidden="true" class="size-4" />
                    </Button>
                  {/snippet}
                </Tooltip>
              </div>
            {/each}
            {#if editableScoring}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onclick={() => (pickerOpen = true)}
              >
                <Plus aria-hidden="true" class="size-4" />
                {m.problemPicker_addButton()}
              </Button>
            {/if}
          </div>
        </div>

        <div>
          <div class="text-body-sm font-medium">
            {m.contestDetail_settingsLanguagesLabel()}
          </div>
          <div class="mt-2 flex flex-wrap gap-2">
            {#each supportedLanguages as lang (lang)}
              {@const checked = ($form.allowedLanguages ?? []).includes(lang)}
              <button
                type="button"
                class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-body-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 {checked
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-[color:var(--color-panel)] text-foreground hover:border-border-strong'}"
                onclick={() => toggleLanguage(lang)}
                aria-pressed={checked}
                disabled={!editableScoring}
              >
                {lang}
              </button>
            {/each}
          </div>
        </div>

        <FormField
          label={m.contestDetail_settingsCooldownLabel()}
          for="contest-settings-cooldown"
          hint={cooldownFloorSec > 0
            ? m.activitySettings_cooldownFloorHint({ floor: cooldownFloorSec })
            : undefined}
          error={$errors.submitCooldownSec?.[0]}
        >
          <input
            id="contest-settings-cooldown"
            class={fieldClass}
            type="number"
            min={cooldownFloorSec}
            max="3600"
            bind:value={$form.submitCooldownSec}
            disabled={!editableScoring}
            aria-invalid={$errors.submitCooldownSec ? "true" : undefined}
            aria-describedby={$errors.submitCooldownSec
              ? "contest-settings-cooldown-error"
              : cooldownFloorSec > 0
                ? "contest-settings-cooldown-hint"
                : undefined}
          />
        </FormField>

        <FormField
          label={m.contestDetail_settingsPenaltyMinutesLabel()}
          for="contest-settings-penalty"
          help={m.contestDetail_settingsPenaltyMinutesHint()}
          error={$errors.penaltyMinutesPerWrong?.[0]}
        >
          <input
            id="contest-settings-penalty"
            class={fieldClass}
            type="number"
            min="0"
            max="1440"
            bind:value={$form.penaltyMinutesPerWrong}
            disabled={!editableScoring}
            aria-invalid={$errors.penaltyMinutesPerWrong ? "true" : undefined}
            aria-describedby={$errors.penaltyMinutesPerWrong
              ? "contest-settings-penalty-error"
              : undefined}
          />
        </FormField>

        <FormField
          label={m.contestDetail_settingsFreezeLabel()}
          for="contest-settings-freeze"
          help={m.contestDetail_settingsFreezeHint()}
          error={$errors.frozenAt?.[0]}
        >
          <div class="flex items-center gap-2">
            <input
              id="contest-settings-freeze"
              class={fieldClass}
              type="datetime-local"
              bind:value={$form.frozenAt}
              disabled={!editableScoring}
              aria-invalid={$errors.frozenAt ? "true" : undefined}
              aria-describedby={$errors.frozenAt
                ? "contest-settings-freeze-error contest-settings-freeze-tz"
                : "contest-settings-freeze-tz"}
            />
            <span
              id="contest-settings-freeze-tz"
              class="shrink-0 text-caption text-muted-foreground"
            >
              {m.schedule_utcOffset()}
            </span>
          </div>
        </FormField>
      </div>
    </section>

    {#if confirmingDelete}
      <div class="flex flex-wrap items-center justify-end gap-2">
        <span class="mr-auto text-caption text-muted-foreground">
          {m.contestDetail_settingsDeleteConfirmBody()}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={$submitting}
          onclick={() => (confirmingDelete = false)}
        >
          {m.contestDetail_settingsDeleteConfirmCancel()}
        </Button>
        <Button
          type="submit"
          formaction="?/deleteContest"
          variant="destructive"
          size="sm"
          disabled={$submitting}
        >
          <Trash2 class="mr-1 size-4" aria-hidden="true" />
          {m.contestDetail_settingsDeleteConfirmConfirm()}
        </Button>
      </div>
    {:else}
      <div class="flex flex-wrap items-center justify-end gap-2">
        {#if isDraft}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="mr-auto text-destructive hover:text-destructive"
            disabled={$submitting}
            onclick={() => (confirmingDelete = true)}
          >
            <Trash2 class="mr-1 size-4" aria-hidden="true" />
            {m.contestDetail_settingsDeleteButton()}
          </Button>
        {/if}

        <Button type="submit" variant="default" size="sm" disabled={$submitting || isEnded}>
          {m.contestDetail_settingsSaveButton()}
        </Button>

        {#if isDraft}
          <Button
            type="submit"
            formaction="?/publishContest"
            variant="default"
            size="sm"
            disabled={$submitting}
          >
            <Send class="mr-1 size-4" aria-hidden="true" />
            {m.contestDetail_settingsPublishButton()}
          </Button>
        {/if}
      </div>
    {/if}
  </form>
</section>

{#if editableScoring}
  <ProblemSelectDialog
    bind:open={pickerOpen}
    {candidateProblems}
    selectedIds={$form.problems.map((problem) => problem.problemId)}
    onConfirm={addProblems}
  />
{/if}
