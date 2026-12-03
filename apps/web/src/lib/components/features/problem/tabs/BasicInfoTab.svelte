<script lang="ts">
  import { untrack } from "svelte";
  import type { SuperValidated } from "sveltekit-superforms";
  import { appSuperForm } from "#lib/utils/super-form.js";
  import type {
    JudgeType,
    ProblemBasicInfo,
    ProblemDifficulty,
    ProblemSample,
    ProblemVisibility,
  } from "@nojv/core";
  import * as Select from "#lib/components/primitives/ui/select/index.js";
  import { m } from "#lib/paraglide/messages.js";
  import { inputClassName } from "#lib/utils/css.js";
  import TagSelect from "#lib/components/primitives/ui/TagSelect.svelte";
  import HelpTooltip from "#lib/components/primitives/ui/HelpTooltip.svelte";
  import ImageDropZone from "#lib/components/primitives/ui/ImageDropZone.svelte";
  import SamplesEditor from "#lib/components/features/problem/statement/SamplesEditor.svelte";
  import ToggleSwitch from "#lib/components/primitives/ui/ToggleSwitch.svelte";
  import type { FormMessage } from "#lib/types/form-message.js";

  const textareaClassName = `${inputClassName} min-h-28 resize-y`;

  interface Props {
    formData: SuperValidated<ProblemBasicInfo, FormMessage>;
    problemId: string;
    visibility: ProblemVisibility;
    adminMayPublish: boolean;
    showRuntimeLimits?: boolean;
    runtimeLimitsLocked?: boolean;
    isOwner?: boolean;
    canManageVisibility?: boolean;
    judgeType?: JudgeType | undefined;
    ondirtychange?: (dirty: boolean) => void;
  }

  let {
    formData,
    problemId,
    visibility,
    adminMayPublish,
    showRuntimeLimits = false,
    runtimeLimitsLocked = false,
    isOwner = false,
    canManageVisibility = true,
    judgeType,
    ondirtychange,
  }: Props = $props();

  let attempted = $state(false);
  let formEl = $state<HTMLFormElement | null>(null);

  export function save() {
    formEl?.requestSubmit();
  }

  const {
    form,
    errors,
    submitting,
    tainted,
    message: formMessage,
    enhance,
  } = appSuperForm(
    untrack(() => formData),
    {
      dataType: "json",
      resetForm: false,
      applyAction: "never",
      onSubmit: ({ jsonData }) => {
        attempted = true;
        jsonData(submittedFields());
      },
      onUpdated: ({ form: updated }) => {
        if (updated.message?.kind !== "success") return;
        visibilityDraft = null;
        consentDraft = null;
      },
    },
  );

  let visibilityDraft = $state<ProblemVisibility | null>(null);
  let consentDraft = $state<boolean | null>(null);
  let shownVisibility = $derived(visibilityDraft ?? visibility);
  let shownConsent = $derived(consentDraft ?? adminMayPublish);
  let visibilityChanged = $derived(canManageVisibility && shownVisibility !== visibility);
  let consentChanged = $derived(
    shownVisibility === "private" && shownConsent !== adminMayPublish,
  );

  function submittedFields(): ProblemBasicInfo {
    return {
      title: $form.title,
      difficulty: $form.difficulty,
      statement: $form.statement,
      inputFormat: $form.inputFormat,
      outputFormat: $form.outputFormat,
      interactionFormat: $form.interactionFormat,
      samples: $form.samples,
      tags: $form.tags,
      ...(showRuntimeLimits
        ? { timeLimitMs: $form.timeLimitMs, memoryLimitMb: $form.memoryLimitMb }
        : {}),
      ...(visibilityChanged ? { visibility: shownVisibility } : {}),
      ...(consentChanged ? { adminMayPublish: shownConsent } : {}),
    };
  }

  $effect(() => {
    const fieldsTainted = $tainted ? Object.values($tainted).some(Boolean) : false;
    ondirtychange?.(fieldsTainted || visibilityChanged || consentChanged);
  });

  let tags = $state<string[]>($form.tags ?? []);
  $effect(() => {
    $form.tags = tags;
  });

  let samples = $state<ProblemSample[]>($form.samples ?? []);
  $effect(() => {
    $form.samples = samples;
  });

  let showAdvanced = $state(false);

  const validationMessages: Record<string, () => string> = {
    validation_required: m.validation_required,
    validation_tooLong: m.validation_tooLong,
  };

  function tr(err: string[] | undefined): string {
    if (!err?.length) return "";
    const first = err[0] ?? "";
    return validationMessages[first]?.() ?? first;
  }

  const difficultyLabels: Record<string, () => string> = {
    easy: m.admin_difficultyEasy,
    medium: m.admin_difficultyMedium,
    hard: m.admin_difficultyHard,
  };

  const visibilityLabels: Record<string, () => string> = {
    private: m.admin_visibilityPrivate,
    public: m.admin_visibilityPublic,
  };
</script>

<form bind:this={formEl} class="grid gap-4" method="POST" action="?/update" use:enhance>
  <label class="text-body-sm text-muted-foreground">
    <span>{m.admin_title()} <span class="text-destructive">*</span></span>
    <input class={inputClassName} name="title" bind:value={$form.title} />
    {#if attempted && $errors.title}<span class="text-body-sm text-destructive">
        {tr($errors.title)}
      </span>{/if}
  </label>

  <div class="grid gap-4 md:grid-cols-2">
    <div class="space-y-1.5">
      <span class="text-body-sm text-muted-foreground">
        {m.admin_difficulty()} <span class="text-destructive">*</span>
      </span>
      <Select.Root
        type="single"
        name="difficulty"
        value={$form.difficulty}
        onValueChange={(v) => {
          $form.difficulty = v as ProblemDifficulty;
        }}
      >
        <Select.Trigger class="w-full">
          {difficultyLabels[$form.difficulty]?.() ?? $form.difficulty}
        </Select.Trigger>
        <Select.Content>
          <Select.Item value="easy" label={m.admin_difficultyEasy()}>
            {m.admin_difficultyEasy()}
          </Select.Item>
          <Select.Item value="medium" label={m.admin_difficultyMedium()}>
            {m.admin_difficultyMedium()}
          </Select.Item>
          <Select.Item value="hard" label={m.admin_difficultyHard()}>
            {m.admin_difficultyHard()}
          </Select.Item>
        </Select.Content>
      </Select.Root>
      {#if attempted && $errors.difficulty}<span class="text-body-sm text-destructive">
          {tr($errors.difficulty)}
        </span>{/if}
    </div>
    <div class="space-y-1.5">
      <span class="text-body-sm text-muted-foreground">
        {m.admin_visibility()} <span class="text-destructive">*</span>
        <HelpTooltip text={m.admin_helpVisibility()} />
      </span>
      {#if !canManageVisibility}
        <p class="py-2 text-body-sm">
          {visibilityLabels[visibility]?.() ?? visibility}
        </p>
      {:else if visibility === "private"}
        <Select.Root
          type="single"
          value={shownConsent ? "admin_may_publish" : "private"}
          onValueChange={(value) => {
            consentDraft = value === "admin_may_publish";
          }}
        >
          <Select.Trigger class="w-full">
            {shownConsent
              ? m.admin_visibilityStudentAllowAdmin()
              : m.admin_visibilityStudentPrivate()}
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="private" label={m.admin_visibilityStudentPrivate()}>
              {m.admin_visibilityStudentPrivate()}
            </Select.Item>
            <Select.Item
              value="admin_may_publish"
              label={m.admin_visibilityStudentAllowAdmin()}
            >
              {m.admin_visibilityStudentAllowAdmin()}
            </Select.Item>
          </Select.Content>
        </Select.Root>
      {:else}
        <Select.Root
          type="single"
          name="visibility"
          value={shownVisibility}
          onValueChange={(v) => {
            visibilityDraft = v as ProblemVisibility;
          }}
        >
          <Select.Trigger class="w-full">
            {visibilityLabels[shownVisibility]?.() ?? shownVisibility}
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="private" label={m.admin_visibilityPrivate()}>
              {m.admin_visibilityPrivate()}
            </Select.Item>
            <Select.Item value="public" label={m.admin_visibilityPublic()}>
              {m.admin_visibilityPublic()}
            </Select.Item>
          </Select.Content>
        </Select.Root>
        {#if isOwner && shownVisibility === "private"}
          <div
            class="mt-2 flex items-start justify-between gap-4 rounded-xl border border-border-subtle p-3"
          >
            <div class="min-w-0">
              <p class="text-body-sm font-semibold">{m.admin_visibilityStudentAllowAdmin()}</p>
              <p
                id="admin-publication-permission-hint"
                class="mt-0.5 text-caption text-muted-foreground"
              >
                {m.admin_visibilityStudentAllowAdminHint()}
              </p>
            </div>
            <ToggleSwitch
              id="admin-publication-permission"
              label={m.admin_visibilityStudentAllowAdmin()}
              descriptionId="admin-publication-permission-hint"
              bind:checked={() => shownConsent, (checked) => (consentDraft = checked)}
            />
          </div>
        {/if}
      {/if}
    </div>
  </div>

  <label class="text-body-sm text-muted-foreground">
    <span>
      {m.admin_statement()} <span class="text-destructive">*</span>
      <HelpTooltip text={m.admin_statementTooltip()} />
    </span>
    <ImageDropZone
      class="{textareaClassName} min-h-40"
      name="statement"
      bind:value={$form.statement}
      {problemId}
    />
    {#if attempted && $errors.statement}<span class="text-body-sm text-destructive">
        {tr($errors.statement)}
      </span>{/if}
  </label>

  {#if showRuntimeLimits}
    <div class="grid gap-4 md:grid-cols-2">
      <label class="text-body-sm text-muted-foreground">
        <span>{m.admin_timeLimitMs()} <span class="text-destructive">*</span></span>
        <input
          class={inputClassName}
          name="timeLimitMs"
          type="number"
          min="100"
          max="30000"
          required
          disabled={runtimeLimitsLocked}
          bind:value={$form.timeLimitMs}
        />
        {#if attempted && $errors.timeLimitMs}<span class="text-body-sm text-destructive">
            {tr($errors.timeLimitMs)}
          </span>{/if}
      </label>
      <label class="text-body-sm text-muted-foreground">
        <span>{m.admin_memoryLimitMb()} <span class="text-destructive">*</span></span>
        <input
          class={inputClassName}
          name="memoryLimitMb"
          type="number"
          min="16"
          max="1024"
          required
          disabled={runtimeLimitsLocked}
          bind:value={$form.memoryLimitMb}
        />
        {#if attempted && $errors.memoryLimitMb}<span class="text-body-sm text-destructive">
            {tr($errors.memoryLimitMb)}
          </span>{/if}
      </label>
      {#if runtimeLimitsLocked}
        <p class="text-caption text-muted-foreground md:col-span-2">
          {m.admin_runtimeLimitsLocked()}
        </p>
      {/if}
    </div>
  {/if}

  <div class="grid gap-4 md:grid-cols-2">
    <label class="text-body-sm text-muted-foreground">
      <span>
        {m.admin_inputFormat()}
        <HelpTooltip text={m.admin_inputFormatTooltip()} />
      </span>
      <ImageDropZone
        class={textareaClassName}
        name="inputFormat"
        bind:value={$form.inputFormat}
        {problemId}
      />
      {#if attempted && $errors.inputFormat}<span class="text-body-sm text-destructive">
          {tr($errors.inputFormat)}
        </span>{/if}
    </label>
    <label class="text-body-sm text-muted-foreground">
      <span>
        {m.admin_outputFormat()} <span class="text-destructive">*</span>
        <HelpTooltip text={m.admin_outputFormatTooltip()} />
      </span>
      <ImageDropZone
        class={textareaClassName}
        name="outputFormat"
        bind:value={$form.outputFormat}
        {problemId}
      />
      {#if attempted && $errors.outputFormat}<span class="text-body-sm text-destructive">
          {tr($errors.outputFormat)}
        </span>{/if}
    </label>
  </div>

  {#if judgeType === "interactive"}
    <label class="text-body-sm text-muted-foreground">
      <span>
        {m.admin_interactionFormat()}
        <HelpTooltip text={m.admin_interactionFormatTooltip()} />
      </span>
      <ImageDropZone
        class={textareaClassName}
        name="interactionFormat"
        bind:value={$form.interactionFormat}
        {problemId}
      />
      {#if attempted && $errors.interactionFormat}<span class="text-body-sm text-destructive">
          {tr($errors.interactionFormat)}
        </span>{/if}
    </label>
  {/if}

  <SamplesEditor bind:samples {judgeType} {problemId} />

  <button
    type="button"
    class="text-body-sm text-muted-foreground transition-colors duration-fast ease-out-soft hover:text-foreground text-left"
    onclick={() => (showAdvanced = !showAdvanced)}
  >
    {showAdvanced ? "▾" : "▸"}
    {m.admin_advancedOptions()}
  </button>
  {#if showAdvanced}
    <div class="grid gap-4">
      <div class="text-body-sm text-muted-foreground">
        <span>{m.admin_tags()}</span>
        <div class="mt-2">
          <TagSelect bind:tags label={m.admin_tags()} />
        </div>
      </div>
    </div>
  {/if}

  {#if $submitting || $formMessage}
    <div class="mt-2 flex items-center justify-end gap-3">
      {#if $submitting}
        <span class="text-body-sm text-muted-foreground">{m.common_saving()}</span>
      {:else if $formMessage?.kind === "error"}
        <span class="text-body-sm text-destructive" role="alert">{$formMessage.text}</span>
      {:else}
        <span class="text-body-sm text-success">{m.common_saved()}</span>
      {/if}
    </div>
  {/if}
</form>
