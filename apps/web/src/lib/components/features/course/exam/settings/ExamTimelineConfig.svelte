<script lang="ts">
  import type { SuperForm } from "sveltekit-superforms";
  import type { ExamSettingsForm } from "@nojv/core";
  import type { FormMessage } from "#lib/types/form-message.js";
  import { inputClassName } from "#lib/utils/css.js";
  import LateSubmissionFields from "../../LateSubmissionFields.svelte";
  import { m } from "#lib/paraglide/messages.js";

  type Sf = SuperForm<ExamSettingsForm, FormMessage>;

  interface Props {
    form: Sf["form"];
    errors: Sf["errors"];
    editableStart: boolean;
    editableEnd: boolean;
    isRunning: boolean;
  }

  let { form, errors, editableStart, editableEnd, isRunning }: Props = $props();
</script>

<LateSubmissionFields
  bind:dueAt={$form.dueAt}
  bind:finalAt={$form.endsAt}
  bind:allowLateSubmissions={$form.allowLateSubmissions}
  bind:latePenalty={$form.latePenalty}
  finalName="endsAt"
  dueErrors={$errors.dueAt}
  finalErrors={$errors.endsAt}
  penaltyInvalid={!!$errors.latePenalty}
  editablePolicy={editableStart}
  {editableEnd}
  editableDue={editableEnd}
  pointsBased={$form.scoringMode === "point_sum"}
>
  {#snippet startField()}
    <div>
      <label class="text-body-sm font-medium" for="settings-starts">
        {m.examDetail_settingsStartsLabel()}
      </label>
      <input
        id="settings-starts"
        class={inputClassName}
        type="datetime-local"
        bind:value={$form.startsAt}
        disabled={!editableStart}
      />
      {#if $errors.startsAt}
        <p class="mt-1 text-caption text-destructive">{$errors.startsAt}</p>
      {/if}
    </div>
  {/snippet}
</LateSubmissionFields>
{#if isRunning}
  <p class="mt-1 text-caption text-muted-foreground">
    {m.examDetail_settingsEndsRunningHint()}
  </p>
{/if}
