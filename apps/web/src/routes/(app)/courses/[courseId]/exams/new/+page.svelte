<script lang="ts">
  import ActivityWeights from "#lib/components/features/course/ActivityWeights.svelte";
  import { untrack } from "svelte";
  import { appSuperForm } from "#lib/utils/super-form.js";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import Lock from "@lucide/svelte/icons/lock";
  import Link2 from "@lucide/svelte/icons/link-2";
  import Shield from "@lucide/svelte/icons/shield";

  import { supportedLanguages, type Language } from "@nojv/core";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import FormError from "#lib/components/primitives/ui/FormError.svelte";
  import ToggleSwitch from "#lib/components/primitives/ui/ToggleSwitch.svelte";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import LateSubmissionFields from "#lib/components/features/course/LateSubmissionFields.svelte";
  import IpWhitelistField from "#lib/components/features/course/exam/IpWhitelistField.svelte";
  import HelpTooltip from "#lib/components/primitives/ui/HelpTooltip.svelte";
  import ProblemPicker from "#lib/components/features/course/exam/ProblemPicker.svelte";
  import { inputClassName } from "#lib/utils/css.js";
  import { toggleArrayItem } from "#lib/utils/index.js";
  import { restoreDateTimeFields, serializeDateTimeFields } from "#lib/utils/datetime-form.js";
  import { m } from "#lib/paraglide/messages.js";
  import type { FormMessage } from "#lib/types/form-message.js";
  import type { PageData } from "./$types";

  let { data }: { data: PageData } = $props();
  const courseId = $derived(data.form.data.courseId);

  const {
    form,
    errors,
    enhance,
    message: formMessage,
    submitting,
  } = appSuperForm<typeof data.form.data>(
    untrack(() => data.form),
    {
      dataType: "json",
      resetForm: false,
      onSubmit: ({ jsonData }) => {
        jsonData(serializeDateTimeFields($form, ["startsAt", "dueAt", "endsAt"]));
      },
      onUpdate: ({ form }) => {
        form.data = restoreDateTimeFields(form.data, ["startsAt", "dueAt", "endsAt"]);
      },
    },
  );

  let advancedOpen = $state(false);

  function toggleLanguage(lang: Language) {
    $form.allowedLanguages = toggleArrayItem($form.allowedLanguages ?? [], lang);
  }

  function scheduleError(error: unknown, field: "startsAt" | "endsAt") {
    const raw = Array.isArray(error) ? error[0] : error;
    if (typeof raw !== "string" || !raw) return null;
    if (raw.includes("endsAt must be later than startsAt")) {
      return m.examCreate_scheduleOrder();
    }
    const label = field === "startsAt" ? m.examCreate_startsLabel() : m.examCreate_endsLabel();
    if (raw.includes("Too small") || raw.includes("expected")) {
      return m.examCreate_scheduleRequired({ field: label });
    }
    return m.examCreate_scheduleInvalid({ field: label });
  }
</script>

<PageContainer width="form" class="space-y-6">
  {#if $formMessage?.kind === "success"}
    <p class="text-body-sm text-success">{$formMessage.text}</p>
  {/if}

  <form method="POST" use:enhance class="space-y-5">
    <FormError message={$formMessage?.kind === "error" ? $formMessage.text : null} />

    <input type="hidden" name="courseId" value={$form.courseId} />

    <div
      class="space-y-8 rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-5 shadow-rest backdrop-blur"
    >
      <section class="space-y-1">
        <header class="mb-6 flex items-center gap-3">
          <div>
            <h2 class="text-title-sm font-medium">
              {m.examCreate_basicsCardTitle()}
            </h2>
          </div>
        </header>

        <div class="space-y-4">
          <div>
            <label class="text-body-sm font-medium" for="title">
              {m.examCreate_titleLabel()} <span class="text-destructive">*</span>
            </label>
            <input
              id="title"
              class={inputClassName}
              type="text"
              placeholder={m.examCreate_titlePlaceholder()}
              bind:value={$form.title}
              aria-invalid={$errors.title ? "true" : undefined}
            />
            {#if $errors.title}
              <p class="mt-1 text-caption text-destructive">{$errors.title}</p>
            {/if}
          </div>

          <div>
            <label class="text-body-sm font-medium" for="summary">
              {m.examCreate_summaryLabel()}
            </label>
            <textarea
              id="summary"
              class="{inputClassName} min-h-24 resize-y"
              placeholder={m.examCreate_summaryPlaceholder()}
              bind:value={$form.summary}></textarea>
            {#if $errors.summary}
              <p class="mt-1 text-caption text-destructive">{$errors.summary}</p>
            {/if}
          </div>
        </div>
      </section>

      <section class="border-t border-border-subtle pt-8">
        <div class="flex items-start justify-between gap-4">
          <div class="flex-1">
            <div class="flex items-center gap-2">
              <h2 class="text-title-sm font-medium">{m.examPassword_label()}</h2>
              <HelpTooltip text={m.examPassword_help()} />
            </div>
            <p id="exam-password-description" class="mt-1 text-caption text-muted-foreground">
              {m.examPassword_createHint()}
            </p>
          </div>
          <ToggleSwitch
            id="exam-password-enabled"
            label={m.examPassword_label()}
            descriptionId="exam-password-description"
            bind:checked={$form.examPasswordEnabled}
          />
        </div>
      </section>

      <section class="border-t border-border-subtle pt-8">
        <header class="mb-6 flex items-center gap-3">
          <div>
            <h2 class="text-title-sm font-medium">
              {m.examCreate_problemsCardTitle()}
            </h2>
          </div>
        </header>

        <ProblemPicker
          candidateProblems={data.candidateProblems}
          problemIds={$form.problems.map((p) => p.problemId)}
          onProblemIdsChange={(ids) =>
            ($form.problems = ids.map(
              (id) =>
                $form.problems.find((p) => p.problemId === id) ?? {
                  problemId: id,
                  points: 100,
                },
            ))}
          error={$form.problems.length
            ? undefined
            : $errors.problems
              ? m.examCreate_problemsEmptyHint()
              : undefined}
        />
        <ActivityWeights
          allocationError={$errors.problems?._errors ? m.activityWeights_invalid() : undefined}
          problems={$form.problems}
          titles={Object.fromEntries(
            [
              ...data.candidateProblems.personalProblems,
              ...data.candidateProblems.publicProblems,
            ].map((p) => [p.id, p.title]),
          )}
          onchange={(rows) => ($form.problems = rows)}
        />
      </section>

      <section class="border-t border-border-subtle pt-8">
        <header class="mb-6 flex items-center gap-3">
          <div>
            <h2 class="text-title-sm font-medium">
              {m.examCreate_scheduleCardTitle()}
            </h2>
          </div>
        </header>

        <LateSubmissionFields
          bind:dueAt={$form.dueAt}
          bind:finalAt={$form.endsAt}
          bind:allowLateSubmissions={$form.allowLateSubmissions}
          bind:latePenalty={$form.latePenalty}
          finalName="endsAt"
          dueErrors={$errors.dueAt}
          finalErrors={$errors.endsAt}
          penaltyInvalid={!!$errors.latePenalty}
          pointsBased={$form.scoringMode === "point_sum"}
        >
          {#snippet startField()}
            <div>
              <label class="text-body-sm font-medium" for="startsAt">
                {m.examCreate_startsLabel()}
                <HelpTooltip text={m.assignmentCreate_opensHint()} />
                <span class="text-destructive">*</span>
              </label>
              <input
                id="startsAt"
                class={inputClassName}
                type="datetime-local"
                bind:value={$form.startsAt}
                aria-invalid={$errors.startsAt ? "true" : undefined}
              />
              {#if scheduleError($errors.startsAt, "startsAt")}
                <p class="mt-1 text-caption text-destructive">
                  {scheduleError($errors.startsAt, "startsAt")}
                </p>
              {/if}
            </div>
          {/snippet}
        </LateSubmissionFields>
      </section>

      <section class="border-t border-border-subtle pt-8">
        <button
          type="button"
          class="flex w-full items-center gap-3 text-left"
          onclick={() => (advancedOpen = !advancedOpen)}
          aria-expanded={advancedOpen}
        >
          <ChevronRight
            aria-hidden="true"
            class="h-4 w-4 transition-transform {advancedOpen ? 'rotate-90' : ''}"
          />
          <div>
            <h2 class="text-title-sm font-medium">
              {m.examCreate_advancedCardTitle()}
            </h2>
          </div>
        </button>

        {#if advancedOpen}
          <div class="mt-6 border-t border-border-subtle pt-6">
            <div>
              <span class="text-body-sm font-medium">{m.examCreate_languagesLabel()}</span>
              <p class="mt-1 text-caption text-muted-foreground">
                {m.examCreate_languagesHint()}
              </p>
              <div class="mt-3 flex flex-wrap gap-2">
                {#each supportedLanguages as lang (lang)}
                  {@const checked = ($form.allowedLanguages ?? []).includes(lang)}
                  <button
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-body-sm font-medium transition-colors {checked
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-[color:var(--color-panel)] text-foreground hover:border-border-strong'}"
                    onclick={() => toggleLanguage(lang)}
                    aria-pressed={checked}
                  >
                    {lang}
                  </button>
                {/each}
              </div>
            </div>
          </div>
        {/if}
      </section>

      <section class="border-t border-border-subtle pt-8">
        <header class="mb-6 flex items-center gap-3">
          <div>
            <h2 class="text-title-sm font-medium">
              {m.examCreate_proctoringCardTitle()}
            </h2>
          </div>
        </header>

        <div class="space-y-3">
          <div
            class="flex items-start justify-between gap-4 rounded-md border border-border bg-[color:var(--color-panel)] px-5 py-4.5 transition-colors {$form.pageLockEnabled
              ? 'border-[color:var(--color-primary)]/28'
              : ''}"
          >
            <span
              class="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md transition-colors {$form.pageLockEnabled
                ? 'bg-[color:var(--color-primary)]/14 text-primary'
                : 'bg-muted text-muted-foreground'}"
            >
              <Lock class="h-5 w-5" aria-hidden="true" />
            </span>
            <div class="flex-1">
              <label for="page-lock-toggle" class="font-semibold tracking-[-0.005em]">
                {m.examCreate_pageLockLabel()}
              </label>
              <p
                id="page-lock-description"
                class="mt-1 text-caption leading-relaxed text-muted-foreground"
              >
                {m.examCreate_pageLockDesc()}
              </p>
            </div>
            <ToggleSwitch
              id="page-lock-toggle"
              label={m.examCreate_pageLockLabel()}
              descriptionId="page-lock-description"
              bind:checked={$form.pageLockEnabled}
            />
          </div>

          <div
            class="rounded-md border border-border bg-[color:var(--color-panel)] px-5 py-4.5 transition-colors {$form.ipBindingEnabled
              ? 'border-[color:var(--color-primary)]/28'
              : ''}"
          >
            <div class="flex items-start justify-between gap-4">
              <span
                class="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md transition-colors {$form.ipBindingEnabled
                  ? 'bg-[color:var(--color-primary)]/14 text-primary'
                  : 'bg-muted text-muted-foreground'}"
              >
                <Link2 class="h-5 w-5" aria-hidden="true" />
              </span>
              <div class="flex-1">
                <label for="ip-binding-toggle" class="font-semibold tracking-[-0.005em]">
                  {m.examCreate_ipBindingLabel()}
                </label>
                <p
                  id="ip-binding-description"
                  class="mt-1 text-caption leading-relaxed text-muted-foreground"
                >
                  {m.examCreate_ipBindingDesc()}
                </p>
              </div>
              <ToggleSwitch
                id="ip-binding-toggle"
                label={m.examCreate_ipBindingLabel()}
                descriptionId="ip-binding-description"
                bind:checked={$form.ipBindingEnabled}
              />
            </div>
          </div>

          <div
            class="rounded-md border border-border bg-[color:var(--color-panel)] px-5 py-4.5 transition-colors {$form.ipWhitelistEnabled
              ? 'border-[color:var(--color-primary)]/28'
              : ''}"
          >
            <div class="flex items-start justify-between gap-4">
              <span
                class="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md transition-colors {$form.ipWhitelistEnabled
                  ? 'bg-[color:var(--color-primary)]/14 text-primary'
                  : 'bg-muted text-muted-foreground'}"
              >
                <Shield class="h-5 w-5" aria-hidden="true" />
              </span>
              <div class="flex-1">
                <label for="ip-whitelist-toggle" class="font-semibold tracking-[-0.005em]">
                  {m.examCreate_ipWhitelistLabel()}
                </label>
                <p
                  id="ip-whitelist-description"
                  class="mt-1 text-caption leading-relaxed text-muted-foreground"
                >
                  {m.examCreate_ipWhitelistDesc()}
                  <span class="text-warning">
                    {m.examCreate_ipWhitelistWarning()}
                  </span>
                </p>
              </div>
              <ToggleSwitch
                id="ip-whitelist-toggle"
                label={m.examCreate_ipWhitelistLabel()}
                descriptionId="ip-whitelist-description"
                bind:checked={$form.ipWhitelistEnabled}
              />
            </div>

            {#if $form.ipWhitelistEnabled}
              <div
                class="mt-3.5 rounded-r-md border-l-[3px] border-primary bg-[color:var(--color-primary)]/4 px-4 py-3.5"
              >
                <IpWhitelistField
                  id="ipWhitelistText"
                  label={m.examCreate_ipWhitelistCidrLabel()}
                  placeholder={m.examCreate_ipWhitelistPlaceholder()}
                  bind:value={$form.ipWhitelistText}
                  importLabel={m.examCreate_ipWhitelistImport()}
                  fileTooLargeMessage={m.examCreate_ipWhitelistFileTooLarge()}
                  ariaInvalid={$errors.ipWhitelistText ? "true" : undefined}
                />
                {#if $errors.ipWhitelistText}
                  <p class="mt-1 text-caption text-destructive">{$errors.ipWhitelistText}</p>
                {/if}
              </div>
            {/if}
          </div>
          {#if $form.ipBindingEnabled || $form.ipWhitelistEnabled}
            <div
              class="rounded-r-md border-l-[3px] border-primary bg-[color:var(--color-primary)]/4 px-4 py-3.5"
            >
              <div class="text-body-sm font-medium">
                {m.examCreate_violationModeLabel()}
              </div>
              <div class="mt-2 flex gap-4">
                <label class="flex items-center gap-1.5 text-body-sm">
                  <input
                    type="radio"
                    name="ipViolationMode"
                    value="block"
                    checked={$form.ipViolationMode === "block"}
                    onchange={() => ($form.ipViolationMode = "block")}
                  />
                  {m.examCreate_violationBlock()}
                </label>
                <label class="flex items-center gap-1.5 text-body-sm">
                  <input
                    type="radio"
                    name="ipViolationMode"
                    value="notify"
                    checked={$form.ipViolationMode === "notify"}
                    onchange={() => ($form.ipViolationMode = "notify")}
                  />
                  {m.examCreate_violationNotify()}
                </label>
              </div>
            </div>
          {/if}
        </div>
      </section>

      <section class="border-t border-border-subtle pt-8">
        <header class="mb-6 flex items-center gap-3">
          <div>
            <h2 class="text-title-sm font-medium">
              {m.examCreate_scoringCardTitle()}
            </h2>
          </div>
        </header>

        <div class="space-y-5">
          <div class="grid gap-5 md:grid-cols-2">
            <div>
              <label class="text-body-sm font-medium" for="scoringMode">
                {m.examCreate_scoringModeLabel()} <span class="text-destructive">*</span>
              </label>
              <select id="scoringMode" class={inputClassName} bind:value={$form.scoringMode}>
                <option value="point_sum">{m.examCreate_scoringModePointSum()}</option>
              </select>
            </div>
            <div>
              <label class="text-body-sm font-medium" for="scoreboardMode">
                {m.examCreate_scoreboardModeLabel()}
              </label>
              <select
                id="scoreboardMode"
                class={inputClassName}
                bind:value={$form.scoreboardMode}
              >
                <option value="live">{m.examCreate_scoreboardLive()}</option>
                <option value="frozen">{m.examCreate_scoreboardFrozen()}</option>
                <option value="hidden">{m.examCreate_scoreboardHidden()}</option>
              </select>
            </div>
          </div>

          <div>
            <label class="text-body-sm font-medium" for="submitCooldownSec">
              {m.examCreate_cooldownLabel()}
            </label>
            <div class="mt-2 flex items-center gap-2">
              <input
                id="submitCooldownSec"
                class="{inputClassName} mt-0 flex-1"
                type="number"
                min={data.submitCooldownFloorSec}
                max="3600"
                bind:value={$form.submitCooldownSec}
              />
              <span class="text-body-sm text-muted-foreground">
                {m.examCreate_cooldownUnit()}
              </span>
            </div>
            <p class="mt-1 text-caption text-muted-foreground">
              {data.submitCooldownFloorSec > 0
                ? m.activitySettings_cooldownFloorHint({ floor: data.submitCooldownFloorSec })
                : m.examCreate_cooldownDesc()}
            </p>
            {#if $errors.submitCooldownSec}
              <p class="mt-1 text-caption text-destructive">{$errors.submitCooldownSec}</p>
            {/if}
          </div>
        </div>
      </section>
    </div>

    <div
      class="flex flex-wrap items-center justify-end gap-3 border-t border-border-subtle pt-6"
    >
      <Button variant="ghost" href={`/courses/${courseId}/exams`} disabled={$submitting}>
        {m.examCreate_cancel()}
      </Button>
      <Button type="submit" variant="outline" formaction="?/saveDraft" disabled={$submitting}>
        {m.examCreate_saveDraft()}
      </Button>
      <Button type="submit" formaction="?/publish" disabled={$submitting}>
        {m.examCreate_publish()}
      </Button>
    </div>
  </form>
</PageContainer>
