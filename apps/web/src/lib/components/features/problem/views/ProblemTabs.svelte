<script lang="ts">
  import { m } from "#lib/paraglide/messages.js";
  import { goto, refreshAll } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { ChevronDown, Plus } from "@lucide/svelte";
  import { DropdownMenu } from "bits-ui";
  import ConfirmDialog from "#lib/components/primitives/ui/ConfirmDialog.svelte";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import { api, apiErrorMessage } from "#lib/services/api.js";
  import { toasts } from "#lib/stores/toast.js";
  import { problemTabHref } from "./problem-tab-href";
  import type { problemDomain } from "@nojv/application";
  import PublicProblemsTab from "../listings/PublicProblemsTab.svelte";
  import MyProblemsTab, { type EditableProblemCard } from "../listings/MyProblemsTab.svelte";

  type ProblemListResult = problemDomain.ProblemListResult;

  interface Props {
    editableProblems: EditableProblemCard[] | null;
    adminProblems: EditableProblemCard[] | null;
    publicResult: ProblemListResult;
    showCreate?: boolean;
    loggedIn?: boolean;
    advancedCreationAllowed?: boolean;
    isAdmin?: boolean;
    canFork?: boolean;
  }

  let {
    editableProblems,
    adminProblems,
    publicResult,
    showCreate,
    loggedIn = false,
    advancedCreationAllowed = false,
    isAdmin = false,
    canFork = false,
  }: Props = $props();

  let creating = $state(false);
  let mounted = $state(false);
  let showCreateMenu = $state(false);

  let currentUrl = $derived(new URL(page.url.href));
  let tab = $derived<"public" | "mine" | "all">(
    isAdmin && currentUrl.searchParams.get("tab") === "all"
      ? "all"
      : showCreate && currentUrl.searchParams.get("tab") === "mine"
        ? "mine"
        : "public",
  );

  onMount(() => {
    mounted = true;
  });

  async function handleCreate(mode: "standard" | "advanced") {
    creating = true;
    showCreateMenu = false;
    try {
      const { body } = await api.problems.create({ mode });
      await goto(`/problems/${body.id}/edit`);
    } catch (e) {
      toasts.error(apiErrorMessage(e, m.problems_createFailed()));
    } finally {
      creating = false;
    }
  }

  function tabHref(nextTab: "public" | "mine" | "all") {
    return problemTabHref(currentUrl, nextTab);
  }

  let showDeleteConfirm = $state(false);
  let deletingProblemId = $state<string | null>(null);
  let isDeleting = $state(false);

  function handleDeleteClick(problemId: string) {
    deletingProblemId = problemId;
    showDeleteConfirm = true;
  }

  async function handleDeleteConfirmed() {
    if (!deletingProblemId) return;
    showDeleteConfirm = false;
    isDeleting = true;
    const problemId = deletingProblemId;
    try {
      await api.problems.delete({ id: problemId });
      await refreshAll();
    } catch (e) {
      toasts.error(apiErrorMessage(e, m.problems_deleteFailed()));
    } finally {
      isDeleting = false;
      deletingProblemId = null;
    }
  }
</script>

<div class="flex flex-col gap-6">
  <div class="flex flex-wrap items-center gap-2">
    <a
      class="rounded-full border px-4 py-2 text-body-sm font-medium transition-[transform,box-shadow,background-color] duration-fast ease-out-soft {tab ===
      'public'
        ? 'border-primary bg-primary text-white'
        : 'border-border hover:-translate-y-0.5 hover:bg-[color:var(--color-panel)]'}"
      href={tabHref("public")}
      aria-current={tab === "public" ? "page" : undefined}
    >
      {m.problems_publicLibrary()}
    </a>
    {#if showCreate}
      <a
        class="rounded-full border px-4 py-2 text-body-sm font-medium transition-[transform,box-shadow,background-color] duration-fast ease-out-soft {tab ===
        'mine'
          ? 'border-primary bg-primary text-white'
          : 'border-border hover:-translate-y-0.5 hover:bg-[color:var(--color-panel)]'}"
        href={tabHref("mine")}
        aria-current={tab === "mine" ? "page" : undefined}
        data-tour="problems-mine"
      >
        {m.problems_myProblems()}
      </a>
    {/if}
    {#if isAdmin}
      <a
        class="rounded-full border px-4 py-2 text-body-sm font-medium transition-[transform,box-shadow,background-color] duration-fast ease-out-soft {tab ===
        'all'
          ? 'border-primary bg-primary text-white'
          : 'border-border hover:-translate-y-0.5 hover:bg-[color:var(--color-panel)]'}"
        href={tabHref("all")}
        aria-current={tab === "all" ? "page" : undefined}
      >
        {m.problems_allProblems()}
      </a>
    {/if}
    {#if showCreate && mounted}
      <div class="relative ml-auto basis-full sm:basis-auto">
        <div class="flex justify-end" data-tour="problems-create">
          <Button
            disabled={creating}
            loading={creating}
            onclick={() => void handleCreate("standard")}
            class="rounded-r-none rounded-l-full"
          >
            <Plus class="size-4" aria-hidden="true" />
            {creating ? m.common_saving() : m.problems_createNew()}
          </Button>
          <DropdownMenu.Root bind:open={showCreateMenu}>
            <DropdownMenu.Trigger disabled={creating}>
              {#snippet child({ props })}
                <Button
                  {...props}
                  aria-label={m.problems_createOptions()}
                  class="rounded-l-none rounded-r-full border-l border-primary-foreground/25 px-2.5"
                >
                  <ChevronDown class="size-4 opacity-80" aria-hidden="true" />
                </Button>
              {/snippet}
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                id="problem-create-options"
                align="end"
                sideOffset={8}
                class="z-[var(--z-dropdown)] w-64 rounded-xl border border-border-subtle bg-[color:var(--color-panel)] p-2 shadow-hover"
              >
                <DropdownMenu.Item
                  disabled={!advancedCreationAllowed}
                  onSelect={() => void handleCreate("advanced")}
                  class="flex w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left text-body-sm outline-none transition-[background-color] duration-fast ease-out-soft hover:bg-accent data-[disabled]:opacity-60 data-[disabled]:hover:bg-transparent data-[highlighted]:bg-accent"
                >
                  <span class="font-semibold">{m.problems_createAdvancedTitle()}</span>
                  <span class="text-caption text-muted-foreground">
                    {advancedCreationAllowed
                      ? m.problems_createAdvancedDescription()
                      : m.problems_createAdvancedNoPermission()}
                  </span>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => void handleCreate("standard")}
                  class="flex w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left text-body-sm outline-none transition-[background-color] duration-fast ease-out-soft hover:bg-accent data-[highlighted]:bg-accent"
                >
                  <span class="font-semibold">{m.problems_createStandardTitle()}</span>
                  <span class="text-caption text-muted-foreground">
                    {m.problems_createStandardDescription()}
                  </span>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
    {/if}
  </div>

  {#if tab === "public"}
    <PublicProblemsTab {publicResult} {loggedIn} {canFork} showCreate={showCreate ?? false} />
  {:else if tab === "mine" && showCreate}
    <MyProblemsTab
      editableProblems={editableProblems ?? []}
      {deletingProblemId}
      {isDeleting}
      onDeleteClick={handleDeleteClick}
    />
  {:else if tab === "all" && isAdmin}
    <MyProblemsTab
      editableProblems={adminProblems ?? []}
      emptyTitle={m.problems_allProblemsEmpty()}
      showOwner
      {deletingProblemId}
      {isDeleting}
      onDeleteClick={handleDeleteClick}
    />
  {/if}
</div>

<ConfirmDialog
  bind:open={showDeleteConfirm}
  title={m.admin_deleteProblemTitle()}
  message={m.admin_deleteProblemMessage()}
  confirmText={m.common_delete()}
  cancelText={m.admin_cancel()}
  variant="danger"
  onconfirm={handleDeleteConfirmed}
  oncancel={() => {
    showDeleteConfirm = false;
    deletingProblemId = null;
  }}
/>
