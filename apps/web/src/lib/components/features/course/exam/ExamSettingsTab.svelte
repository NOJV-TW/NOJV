<script lang="ts" module>
  import type { examDomain } from "@nojv/application";
  import type { ExamSettingsForm } from "@nojv/core";

  export type SettingsTabDetail = examDomain.ExamDetailPage;
  export type SettingsLiveStatus = "draft" | "upcoming" | "running" | "ended";
  export type { ExamSettingsForm };
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import { untrack } from "svelte";
  import type { SuperValidated } from "sveltekit-superforms";
  import { appSuperForm } from "#lib/utils/super-form.js";
  import Trash2 from "@lucide/svelte/icons/trash-2";
  import Send from "@lucide/svelte/icons/send";

  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import FormError from "#lib/components/primitives/ui/FormError.svelte";
  import { toasts } from "#lib/stores/toast.js";
  import { cn } from "#lib/utils/css.js";
  import {
    isoDateTimeToLocal,
    restoreDateTimeFields,
    serializeDateTimeFields,
  } from "#lib/utils/datetime-form.js";
  import { m } from "#lib/paraglide/messages.js";
  import HelpTooltip from "#lib/components/primitives/ui/HelpTooltip.svelte";
  import ToggleSwitch from "#lib/components/primitives/ui/ToggleSwitch.svelte";
  import type { FormMessage } from "#lib/types/form-message.js";
  import ExamBasicSettings from "./settings/ExamBasicSettings.svelte";
  import ExamTimelineConfig from "./settings/ExamTimelineConfig.svelte";
  import ExamProblemConfig from "./settings/ExamProblemConfig.svelte";
  import ExamProctoringConfig from "./settings/ExamProctoringConfig.svelte";

  interface Props {
    form: SuperValidated<ExamSettingsForm, FormMessage>;
    detail: SettingsTabDetail;
    liveStatus: SettingsLiveStatus;
    readOnly?: boolean;
    cooldownFloorSec: number;
    class?: string;
  }

  let {
    form: formProp,
    detail,
    liveStatus,
    readOnly = false,
    cooldownFloorSec,
    class: className,
  }: Props = $props();

  const {
    form,
    errors,
    enhance,
    message: formMessage,
    submitting,
  } = appSuperForm<ExamSettingsForm>(
    untrack(() => formProp),
    {
      dataType: "json",
      resetForm: false,
      applyAction: "never",
      invalidateAll: true,
      onSubmit: ({ jsonData }) => {
        jsonData(
          serializeDateTimeFields($form, ["startsAt", "dueAt", "endsAt"], {
            startsAt: detail.startsAt,
            dueAt: detail.dueAt ?? detail.endsAt,
            endsAt: detail.endsAt,
          }),
        );
      },
      onUpdate: ({ form }) => {
        form.data = restoreDateTimeFields(form.data, ["startsAt", "dueAt", "endsAt"]);
      },
      onUpdated: ({ form: updatedForm }) => {
        if (!updatedForm.valid || updatedForm.message?.kind !== "success") return;
        toasts.success(
          updatedForm.message.text === "Published."
            ? m.examDetail_settingsPublishSuccess()
            : m.examDetail_settingsSaveSuccess(),
        );
        form.update((data) => ({
          ...data,
          startsAt: isoDateTimeToLocal(detail.startsAt),
          dueAt: isoDateTimeToLocal(detail.dueAt ?? detail.endsAt),
          endsAt: isoDateTimeToLocal(detail.endsAt),
        }));
      },
    },
  );

  onMount(() => {
    $form.startsAt = isoDateTimeToLocal(detail.startsAt);
    $form.dueAt = isoDateTimeToLocal(detail.dueAt ?? detail.endsAt);
    $form.endsAt = isoDateTimeToLocal(detail.endsAt);
  });

  const isDraft = $derived(liveStatus === "draft");
  const isUpcoming = $derived(liveStatus === "upcoming");
  const isRunning = $derived(liveStatus === "running");
  const isEnded = $derived(liveStatus === "ended");

  const editableBasics = $derived(isDraft || isUpcoming);
  const editableProctoring = $derived(isDraft || isUpcoming || isRunning);
  const editableScoring = $derived(isDraft || isUpcoming);
  const editableExamPassword = $derived(!isEnded && !detail.manager?.examPasswordLockedAt);

  function lockHint(): string | null {
    if (isRunning) return m.examDetail_settingsLockHintRunning();
    if (isEnded) return m.examDetail_settingsLockHintEnded();
    return null;
  }

  let confirmingDelete = $state(false);

  const lockMsg = $derived(lockHint());
</script>

<section data-slot="exam-settings-tab" class={cn("space-y-6", className)}>
  <header class="flex items-baseline justify-between gap-4">
    <div>
      <h2 class="text-title font-medium leading-tight">
        {m.examDetail_settingsHeading()}
      </h2>
      <p class="mt-1 text-caption text-muted-foreground">
        {m.examDetail_settingsHint()}
      </p>
    </div>
  </header>

  {#if lockMsg}
    <div
      role="note"
      class="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-body-sm text-warning"
    >
      {lockMsg}
    </div>
  {/if}

  <form method="POST" action="?/updateSettings" use:enhance>
    <fieldset disabled={readOnly} class="min-w-0 space-y-5">
      <FormError message={$formMessage?.kind === "error" ? $formMessage.text : null} />

      <ExamBasicSettings {form} {errors} editable={editableBasics} />

      <section
        class="rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-4 shadow-rest"
      >
        <h3 class="mb-4 text-title-sm font-medium">
          {m.examCreate_scheduleCardTitle()}
        </h3>
        <ExamTimelineConfig
          {form}
          {errors}
          editableStart={editableBasics}
          editableEnd={editableBasics || isRunning}
          {isRunning}
        />
      </section>

      <ExamProblemConfig {form} {errors} editable={editableScoring} {cooldownFloorSec} />

      <section
        class="rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-4 shadow-rest"
      >
        <div class="flex items-start justify-between gap-4">
          <div class="flex-1">
            <div class="flex items-center gap-2">
              <h3 class="text-title-sm font-medium">{m.examPassword_label()}</h3>
              <HelpTooltip text={m.examPassword_help()} />
            </div>
            <p
              id="settings-exam-password-description"
              class="mt-1 text-caption text-muted-foreground"
            >
              {#if detail.manager?.examPasswordLockedAt}
                {m.examPassword_locked()}
              {:else if detail.status === "draft"}
                {m.examPassword_draftHint()}
              {:else}
                {m.examPassword_settingsHint()}
              {/if}
            </p>
          </div>
          <ToggleSwitch
            id="settings-exam-password-enabled"
            label={m.examPassword_label()}
            descriptionId="settings-exam-password-description"
            disabled={!editableExamPassword}
            bind:checked={$form.examPasswordEnabled}
          />
        </div>
      </section>

      <ExamProctoringConfig {form} editable={editableProctoring} />

      {#if confirmingDelete}
        <div class="flex flex-wrap items-center justify-end gap-2">
          <span class="mr-auto text-caption text-muted-foreground">
            {m.examDetail_settingsDeleteConfirmBody()}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={$submitting}
            onclick={() => (confirmingDelete = false)}
          >
            {m.examDetail_settingsDeleteConfirmCancel()}
          </Button>
          <Button
            type="submit"
            formaction="?/deleteExam"
            variant="destructive"
            size="sm"
            disabled={$submitting}
          >
            <Trash2 class="mr-1 size-4" aria-hidden="true" />
            {m.examDetail_settingsDeleteConfirmConfirm()}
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
              {m.examDetail_settingsDeleteButton()}
            </Button>
          {/if}

          <Button type="submit" variant="default" size="sm" disabled={$submitting || isEnded}>
            {m.examDetail_settingsSaveButton()}
          </Button>

          {#if isDraft}
            <Button
              type="submit"
              formaction="?/publishExam"
              variant="default"
              size="sm"
              disabled={$submitting}
            >
              <Send class="mr-1 size-4" aria-hidden="true" />
              {m.examDetail_settingsPublishButton()}
            </Button>
          {/if}
        </div>
      {/if}
    </fieldset>
  </form>
</section>
