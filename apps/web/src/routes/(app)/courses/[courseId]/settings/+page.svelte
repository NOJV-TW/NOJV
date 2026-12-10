<script lang="ts">
  import { untrack } from "svelte";
  import { applyAction, enhance as kitEnhance } from "$app/forms";
  import { Copy, Save, Settings, Trash2 } from "@lucide/svelte";
  import { appSuperForm } from "#lib/utils/super-form.js";
  import { m } from "#lib/paraglide/messages.js";
  import * as Dialog from "#lib/components/primitives/ui/dialog/index.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import FormError from "#lib/components/primitives/ui/FormError.svelte";
  import FormField from "#lib/components/primitives/ui/FormField.svelte";
  import { Input } from "#lib/components/primitives/ui/input/index.js";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import { toasts } from "#lib/stores/toast.js";
  import type { FormMessage } from "#lib/types/form-message.js";
  import type { ActionData, PageData } from "./$types";

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const {
    form: updateForm,
    errors,
    enhance,
    message: updateMessage,
    submitting: updateSubmitting,
  } = appSuperForm<typeof data.form.data>(
    untrack(() => data.form),
    {
      resetForm: false,
      taintedMessage: null,
      onUpdated({ form }) {
        if (form.message?.kind === "success") {
          toasts.success(m.courseSettings_saveSuccess());
        }
      },
    },
  );

  let typedConfirmation = $state("");
  let deleting = $state(false);
  let deleteOpen = $state(false);
  let archiveSubmitting = $state(false);
  let archivedLocal = $state(untrack(() => data.archived));
  $effect(() => {
    archivedLocal = data.archived;
  });

  const courseTitle = $derived(data.form.data.title);
  const canDelete = $derived(typedConfirmation === courseTitle && courseTitle.length > 0);

  const updateErrorText = $derived(
    $updateMessage?.kind === "error" ? $updateMessage.text : null,
  );

  function resolveDangerBanner(actionResult: ActionData): string | null {
    if (actionResult == null || !("error" in actionResult)) return null;
    const errorCode = actionResult.error;
    if (typeof errorCode !== "string") return null;
    if (errorCode === "delete_mismatch") return m.courseSettings_deleteMismatchError();
    return errorCode;
  }

  const dangerBanner = $derived(resolveDangerBanner(form));
</script>

<PageContainer width="form" class="space-y-6">
  <section
    class="animate-in animate-in-1 rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-5 shadow-rest backdrop-blur-sm"
  >
    <div class="mb-6 flex items-start gap-3.5">
      <span
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
        aria-hidden="true"
      >
        <Settings aria-hidden="true" class="h-5 w-5" />
      </span>
      <div class="self-center">
        <h2 class="text-title-sm font-medium tracking-[-0.01em]">
          {m.courseSettings_infoCardTitle()}
        </h2>
      </div>
    </div>

    <form method="POST" action="?/updateInfo" use:enhance>
      <fieldset disabled={archivedLocal} class="min-w-0">
        <FormError message={updateErrorText} />

        <FormField
          layout="inline"
          label={m.courseSettings_titleLabel()}
          for="title"
          error={$errors.title?.[0]}
          class="border-b border-border-subtle py-4"
        >
          <Input
            id="title"
            name="title"
            type="text"
            bind:value={$updateForm.title}
            aria-invalid={Boolean($errors.title)}
            aria-describedby={$errors.title ? "title-error" : undefined}
          />
        </FormField>

        <FormField
          layout="inline"
          label={m.courseSettings_descriptionLabel()}
          help={m.courseSettings_descriptionLabelDesc()}
          for="description"
          error={$errors.description?.[0]}
          class="py-4"
        >
          <textarea
            id="description"
            name="description"
            rows="3"
            bind:value={$updateForm.description}
            aria-invalid={Boolean($errors.description)}
            aria-describedby={$errors.description ? "description-error" : undefined}
            class="min-h-24 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-body-sm shadow-rest focus-ring focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30"
          ></textarea>
        </FormField>

        <FormField
          layout="inline"
          label={m.courseSettings_termLabel()}
          class="border-b border-border-subtle py-4"
        >
          <div class="grid grid-cols-2 gap-4">
            <FormField
              label={m.coursesNew_academicYearLabel()}
              for="academicYear"
              error={$errors.academicYear?.[0]}
            >
              <Input
                id="academicYear"
                name="academicYear"
                type="number"
                min="100"
                max="999"
                placeholder={m.coursesNew_academicYearPlaceholder()}
                bind:value={$updateForm.academicYear}
                aria-invalid={Boolean($errors.academicYear)}
                aria-describedby={$errors.academicYear ? "academicYear-error" : undefined}
              />
            </FormField>
            <FormField
              label={m.coursesNew_semesterLabel()}
              for="semester"
              error={$errors.semester?.[0]}
            >
              <select
                id="semester"
                name="semester"
                bind:value={$updateForm.semester}
                aria-invalid={Boolean($errors.semester)}
                aria-describedby={$errors.semester ? "semester-error" : undefined}
                class="h-10 w-full rounded-md border border-input bg-background px-3 text-body-sm shadow-rest focus-ring focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30"
              >
                <option value={undefined}>{m.coursesNew_semesterPlaceholder()}</option>
                <option value={1}>{m.coursesNew_semesterOption1()}</option>
                <option value={2}>{m.coursesNew_semesterOption2()}</option>
                <option value={3}>{m.coursesNew_semesterOption3()}</option>
              </select>
            </FormField>
          </div>
        </FormField>

        <div class="flex items-center justify-end gap-3 pt-4">
          <Button type="submit" loading={$updateSubmitting} disabled={$updateSubmitting}>
            <Save class="h-4 w-4" aria-hidden="true" />
            {m.courseSettings_saveButton()}
          </Button>
        </div>
      </fieldset>
    </form>
  </section>

  <section
    class="animate-in animate-in-2 rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-5 shadow-rest"
  >
    {#if dangerBanner}
      <div
        role="alert"
        aria-live="polite"
        class="mb-4 flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-destructive"
      >
        <p class="text-body-sm font-medium leading-snug">{dangerBanner}</p>
      </div>
    {/if}

    <div
      class="flex flex-col gap-4 border-b border-border-subtle pb-5 md:flex-row md:items-center md:justify-between"
    >
      <div>
        <h2 class="text-body-lg font-semibold tracking-[-0.005em]">
          {#if archivedLocal}
            {m.courseSettings_archiveCardTitleArchived()}
          {:else}
            {m.courseSettings_archiveCardTitleActive()}
          {/if}
        </h2>
        <p class="mt-1.5 max-w-2xl text-caption leading-relaxed text-muted-foreground">
          {m.courseSettings_archiveCardDesc()}
        </p>
      </div>
      <form
        method="POST"
        action="?/toggleArchive"
        use:kitEnhance={() => {
          archiveSubmitting = true;
          archivedLocal = !archivedLocal;
          return async ({ result, update }) => {
            archiveSubmitting = false;
            if (result.type !== "success") {
              archivedLocal = !archivedLocal;
            } else {
              toasts.success(
                archivedLocal
                  ? m.courseSettings_archiveSuccess()
                  : m.courseSettings_unarchiveSuccess(),
              );
            }
            await applyAction(result);
            await update({ reset: false, navigate: false });
          };
        }}
      >
        <input type="hidden" name="archived" value={String(!archivedLocal)} />
        <Button
          type="submit"
          variant="outline"
          loading={archiveSubmitting}
          disabled={archiveSubmitting}
        >
          {#if archivedLocal}
            {m.courseSettings_unarchiveButton()}
          {:else}
            {m.courseSettings_archiveButton()}
          {/if}
        </Button>
      </form>
    </div>

    <div class="mt-4 grid gap-3">
      {#if data.canCopy}
        <div
          class="flex flex-col gap-4 rounded-lg border border-border-subtle bg-background/30 p-4 md:flex-row md:items-center md:justify-between"
        >
          <div class="min-w-0">
            <h3 class="text-body-lg font-semibold tracking-[-0.005em]">
              {m.rollover_start()}
            </h3>
            <p class="mt-1.5 text-caption leading-relaxed text-muted-foreground">
              {m.courseSettings_copyDesc()}
            </p>
          </div>
          <Button
            class="shrink-0"
            href={`/courses/new/from/${data.course.id}`}
            variant="outline"
          >
            <Copy class="size-4" aria-hidden="true" />
            {m.courseSettings_copyButton()}
          </Button>
        </div>
      {/if}
      <div
        class="flex flex-col gap-4 rounded-lg border border-border-subtle bg-background/30 p-4 md:flex-row md:items-center md:justify-between"
      >
        <div class="min-w-0">
          <h3 class="text-body-lg font-semibold tracking-[-0.005em]">
            {m.courseSettings_deleteTitle()}
          </h3>
          <p class="mt-1.5 text-caption leading-relaxed text-muted-foreground">
            {m.courseSettings_deleteDesc()}
          </p>
        </div>
        <Button class="shrink-0" variant="destructive" onclick={() => (deleteOpen = true)}>
          {m.courseSettings_deleteButton()}
        </Button>
      </div>
    </div>
  </section>
</PageContainer>

<Dialog.Root bind:open={deleteOpen}>
  <Dialog.Content class="max-w-lg">
    <Dialog.Header>
      <Dialog.Title>{m.courseSettings_deleteTitle()}</Dialog.Title>
      <Dialog.Description>{m.courseSettings_deleteDesc()}</Dialog.Description>
    </Dialog.Header>
    <form
      method="POST"
      action="?/deleteCourse"
      use:kitEnhance={() => {
        deleting = true;
        return async ({ result, update }) => {
          deleting = false;
          if (result.type === "redirect") {
            toasts.success(m.courseSettings_deleteSuccess());
          }
          await applyAction(result);
          await update({ reset: false, navigate: false });
        };
      }}
      class="space-y-4"
    >
      <label for="typedConfirmation" class="text-caption font-medium text-muted-foreground">
        {m.courseSettings_deleteConfirmLabel({ title: courseTitle })}
      </label>
      <input
        id="typedConfirmation"
        name="typedConfirmation"
        type="text"
        bind:value={typedConfirmation}
        placeholder={courseTitle}
        class="w-full rounded-sm border border-border bg-transparent px-3 py-2 font-mono text-body-sm focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        autocomplete="off"
      />
      <Dialog.Footer>
        <Button type="button" variant="outline" onclick={() => (deleteOpen = false)}>
          {m.courseSettings_copyCancel()}
        </Button>
        <Button
          type="submit"
          variant="destructive"
          loading={deleting}
          disabled={!canDelete || deleting}
        >
          {m.courseSettings_deleteButton()}
        </Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
