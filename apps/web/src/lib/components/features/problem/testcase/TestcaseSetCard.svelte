<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { untrack } from "svelte";
  import { refreshAll } from "$app/navigation";
  import { ChevronDown, ChevronRight, Pencil, Trash2 } from "@lucide/svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { api } from "#lib/services/api.js";
  import { postProblemAction } from "#lib/utils/actions.js";
  import TestcaseRow from "./TestcaseRow.svelte";
  import TestcaseSetEditForm from "./TestcaseSetEditForm.svelte";

  interface TestcaseData {
    id: string;
    ordinal: number;
    inputSize: number;
    outputSize: number | null;
  }

  interface Props {
    set: {
      id: string;
      description: string;
      weight: number;
      testcases: TestcaseData[];
    };
    problemId: string;
    index: number;
  }

  let { set, problemId, index }: Props = $props();

  let expanded = $state(false);
  let editing = $state(false);
  let confirmDelete = $state(false);
  let editingTestcaseId = $state<string | null>(null);
  let loadingTestcaseId = $state<string | null>(null);
  let loadFailed = $state(false);
  let confirmDeleteTestcaseId = $state<string | null>(null);
  let saving = $state(false);
  let actionError = $state<string | null>(null);

  let editDescription = $state(untrack(() => set.description));
  let editWeight = $state(untrack(() => set.weight));

  let editInput = $state("");
  let editOutput = $state("");

  function startEditSet() {
    editDescription = set.description;
    editWeight = set.weight;
    editing = true;
  }

  async function runAction(
    actionName: string,
    fields: Record<string, string>,
    onSuccess: () => void,
  ) {
    saving = true;
    actionError = null;
    try {
      await postProblemAction(problemId, actionName, fields);
      onSuccess();
      await refreshAll();
    } catch (e) {
      actionError = e instanceof Error ? e.message : m.admin_saveFailed();
    } finally {
      saving = false;
    }
  }

  function saveSet() {
    return runAction(
      "updateTestcaseSet",
      {
        setId: set.id,
        data: JSON.stringify({ description: editDescription, weight: editWeight }),
      },
      () => (editing = false),
    );
  }

  function deleteSet() {
    return runAction("deleteTestcaseSet", { setId: set.id }, () => (confirmDelete = false));
  }

  async function startEditTestcase(tc: TestcaseData) {
    loadingTestcaseId = tc.id;
    loadFailed = false;
    try {
      const content = await api.problems.getTestcase({ id: problemId, testcaseId: tc.id });
      editInput = content.input;
      editOutput = content.output ?? "";
      editingTestcaseId = tc.id;
    } catch {
      loadFailed = true;
    } finally {
      loadingTestcaseId = null;
    }
  }

  function saveTestcase(tcId: string) {
    return runAction(
      "updateTestcase",
      { testcaseId: tcId, data: JSON.stringify({ input: editInput, output: editOutput }) },
      () => (editingTestcaseId = null),
    );
  }

  function deleteTestcase(tcId: string) {
    return runAction(
      "deleteTestcase",
      { testcaseId: tcId },
      () => (confirmDeleteTestcaseId = null),
    );
  }
</script>

<div
  class="rounded-lg border border-border-subtle p-2 transition-[box-shadow] duration-fast ease-out-soft hover:shadow-rest"
>
  <div class="flex items-center gap-3">
    <button
      class="flex items-center gap-1 text-body-sm font-semibold"
      onclick={() => (expanded = !expanded)}
      type="button"
    >
      {#if expanded}
        <ChevronDown aria-hidden="true" class="size-4" />
      {:else}
        <ChevronRight aria-hidden="true" class="size-4" />
      {/if}
      #subtask{index}
    </button>

    <span
      class="rounded-full bg-info/15 px-2.5 py-0.5 text-caption font-medium text-info tabular-nums"
    >
      {m.testcases_casesCount({ count: set.testcases.length })}
    </span>

    <span class="text-caption text-muted-foreground tabular-nums">
      {set.weight}
      {m.admin_pts()}
    </span>

    <div class="ml-auto flex items-center gap-2">
      <Tooltip content={m.testcases_editSet()} onclick={startEditSet}>
        {#snippet child({ props })}
          <button
            {...props}
            aria-label={m.testcases_editSet()}
            class="rounded p-1.5 text-muted-foreground transition-[color] duration-fast ease-out-soft hover:bg-transparent hover:text-foreground"
            type="button"
          >
            <Pencil aria-hidden="true" class="size-3.5" />
          </button>
        {/snippet}
      </Tooltip>
      <Tooltip content={m.testcases_deleteSet()} onclick={() => (confirmDelete = true)}>
        {#snippet child({ props })}
          <button
            {...props}
            aria-label={m.testcases_deleteSet()}
            class="rounded p-1.5 text-muted-foreground transition-[color] duration-fast ease-out-soft hover:bg-transparent hover:text-destructive"
            type="button"
          >
            <Trash2 aria-hidden="true" class="size-3.5" />
          </button>
        {/snippet}
      </Tooltip>
    </div>
  </div>

  {#if editing}
    <TestcaseSetEditForm
      bind:editDescription
      {editWeight}
      {problemId}
      {saving}
      onSave={() => void saveSet()}
      onCancel={() => (editing = false)}
      onWeightChange={(v) => (editWeight = v)}
    />
  {/if}

  {#if actionError}
    <p class="mt-2 text-caption text-destructive" role="alert">{actionError}</p>
  {/if}

  {#if confirmDelete}
    <div
      class="mt-3 flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-3"
    >
      <span class="text-body-sm text-destructive">
        {m.testcases_confirmDeleteSet({ name: `#subtask${String(index)}` })}
      </span>
      <button
        class="rounded-full bg-destructive px-4 py-1.5 text-caption font-semibold text-white transition-[transform,box-shadow,background-color] duration-fast ease-out-soft hover:-translate-y-0.5 disabled:opacity-70"
        onclick={deleteSet}
        disabled={saving}
        type="button"
      >
        {saving ? m.testcases_deleting() : m.testcases_confirm()}
      </button>
      <button
        class="rounded-full border border-border px-4 py-1.5 text-caption font-semibold transition-[transform,box-shadow,background-color] duration-fast ease-out-soft hover:-translate-y-0.5"
        onclick={() => (confirmDelete = false)}
        type="button"
      >
        {m.common_cancel()}
      </button>
    </div>
  {/if}

  {#if expanded}
    <div class="mt-3 space-y-2">
      {#each set.testcases as tc (tc.id)}
        <TestcaseRow
          {tc}
          editing={editingTestcaseId === tc.id}
          confirmingDelete={confirmDeleteTestcaseId === tc.id}
          {saving}
          {editInput}
          {editOutput}
          loading={loadingTestcaseId === tc.id}
          onStartEdit={() => void startEditTestcase(tc)}
          onSaveEdit={() => void saveTestcase(tc.id)}
          onCancelEdit={() => (editingTestcaseId = null)}
          onStartDelete={() => (confirmDeleteTestcaseId = tc.id)}
          onConfirmDelete={() => void deleteTestcase(tc.id)}
          onCancelDelete={() => (confirmDeleteTestcaseId = null)}
          onInputChange={(v) => (editInput = v)}
          onOutputChange={(v) => (editOutput = v)}
        />
      {/each}

      {#if set.testcases.length === 0}
        <p class="text-body-sm text-muted-foreground">{m.testcases_noTestcasesInSet()}</p>
      {/if}

      {#if loadingTestcaseId !== null}
        <p class="text-caption text-muted-foreground">{m.testcases_loadingContent()}</p>
      {/if}

      {#if loadFailed}
        <p class="text-caption text-destructive">{m.testcases_contentLoadFailed()}</p>
      {/if}
    </div>
  {/if}
</div>
