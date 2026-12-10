<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { formatBytes } from "#lib/utils/storage-budget-format.js";
  import { enhance, type SubmitFunction } from "$app/forms";
  import { Database, Trash2 } from "@lucide/svelte";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import { Card } from "#lib/components/primitives/ui/card/index.js";
  import ConfirmDialog from "#lib/components/primitives/ui/ConfirmDialog.svelte";
  import EmptyState from "#lib/components/primitives/ui/EmptyState.svelte";
  import TableTextColumnFilter from "#lib/components/primitives/ui/TableTextColumnFilter.svelte";
  import TableSortButton from "#lib/components/primitives/ui/TableSortButton.svelte";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { toasts } from "#lib/stores/toast.js";
  import {
    ariaSort,
    sortDirection,
    sortRows,
    toggleSort,
    type TableSort,
  } from "#lib/utils/table-sort.js";

  let { data } = $props();

  let tagFilter = $state("");
  let digestFilter = $state("");
  let sort = $state<TableSort<"size">>({ key: "size", direction: "desc" });

  type RegistryTag = { tag: string; size: number | null; digest: string | null };

  function filteredTags(tags: RegistryTag[]): RegistryTag[] {
    const tagQuery = tagFilter.trim().toLowerCase();
    const digestQuery = digestFilter.trim().toLowerCase();
    const matches = tags.filter((tag) => {
      const matchesTag = !tagQuery || tag.tag.toLowerCase().includes(tagQuery);
      const matchesDigest =
        !digestQuery || shortDigest(tag.digest).toLowerCase().includes(digestQuery);
      return matchesTag && matchesDigest;
    });
    return sortRows(matches, sort.direction, (tag) => tag.size ?? -1);
  }

  function shortDigest(digest: string | null): string {
    if (!digest) return "—";
    const hex = digest.includes(":") ? (digest.split(":")[1] ?? digest) : digest;
    return hex.slice(0, 12);
  }

  let pending = $state<{
    form: HTMLFormElement;
    title: string;
    message: string;
    confirmText: string;
    variant: "default" | "danger";
  } | null>(null);

  function requestConfirm(
    e: MouseEvent,
    cfg: { title: string; message: string; confirmText: string; variant: "default" | "danger" },
  ) {
    e.preventDefault();
    const form = (e.currentTarget as HTMLButtonElement).form;
    if (!form) return;
    pending = { form, ...cfg };
  }

  function runConfirm() {
    const form = pending?.form;
    pending = null;
    form?.requestSubmit();
  }

  function deleteResult(
    repo: string,
    tag: string,
  ): Exclude<Awaited<ReturnType<SubmitFunction>>, void> {
    return async ({ result, update }) => {
      if (result.type === "success") {
        toasts.success(m.admin_registry_deleteSuccess({ repo, tag }));
        await update({ navigate: false });
      } else if (result.type === "failure") {
        const err =
          (result.data as { error?: string } | undefined)?.error ??
          m.admin_registry_deleteFailed();
        toasts.error(err);
      } else {
        await update({ navigate: false });
      }
    };
  }

  function gcResult(): Exclude<Awaited<ReturnType<SubmitFunction>>, void> {
    return async ({ result, update }) => {
      if (result.type === "success") {
        if ((result.data as { alreadyRunning?: boolean } | undefined)?.alreadyRunning) {
          toasts.info(m.admin_registry_gcAlreadyRunning());
        } else {
          toasts.success(m.admin_registry_gcStarted());
        }
        await update({ navigate: false });
      } else if (result.type === "failure") {
        const err =
          (result.data as { error?: string } | undefined)?.error ?? m.admin_registry_gcFailed();
        toasts.error(err);
      } else {
        await update({ navigate: false });
      }
    };
  }
</script>

<PageContainer class="space-y-4">
  <header class="animate-in flex flex-wrap items-start justify-between gap-3">
    <div class="space-y-1">
      <h1 class="text-title-lg font-semibold">{m.admin_registry_title()}</h1>
      <p class="text-caption text-muted-foreground">{m.admin_registry_subtitle()}</p>
    </div>
    {#if data.configured}
      <form method="POST" action="?/triggerGc" use:enhance={gcResult}>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          onclick={(e) =>
            requestConfirm(e, {
              title: m.admin_registry_gcConfirmTitle(),
              message: m.admin_registry_gcConfirm(),
              confirmText: m.admin_registry_gc(),
              variant: "default",
            })}
        >
          <Trash2 aria-hidden="true" class="h-3.5 w-3.5" />
          {m.admin_registry_gc()}
        </Button>
      </form>
    {/if}
  </header>

  {#if !data.configured}
    <Card variant="surface" size="lg" class="overflow-hidden p-0">
      <EmptyState
        variant="minimal"
        icon={Database}
        title={m.admin_registry_notConfigured()}
        description={m.admin_registry_notConfiguredHint()}
      />
    </Card>
  {:else if data.repositories.length === 0}
    <Card variant="surface" size="lg" class="overflow-hidden p-0">
      <EmptyState
        variant="minimal"
        icon={Database}
        title={m.admin_registry_empty()}
        description={m.admin_registry_emptyHint()}
      />
    </Card>
  {:else}
    <p class="text-caption text-muted-foreground">{m.admin_registry_noPushTimeNote()}</p>
    {#each data.repositories as repo (repo.repo)}
      <Card variant="surface" size="lg" class="overflow-hidden p-0">
        <div class="border-b border-border-subtle px-5 py-3">
          <h2 class="font-mono text-body-sm font-medium">{repo.repo}</h2>
        </div>
        {#if repo.tags.length === 0}
          <p class="px-5 py-6 text-center text-caption text-muted-foreground">
            {m.admin_registry_noTags()}
          </p>
        {:else}
          {@const rows = filteredTags(repo.tags)}
          <div class="overflow-x-auto">
            <table class="w-full text-body-sm">
              <thead>
                <tr
                  class="border-b border-border-subtle text-left text-caption whitespace-nowrap text-muted-foreground"
                >
                  <th class="px-5 py-3 align-middle font-medium">
                    <TableTextColumnFilter
                      label={m.admin_registry_colTag()}
                      filterLabel={m.admin_registry_filterTag()}
                      inputId={`registry-${repo.repo}-tag-filter`}
                      applyLabel={m.common_applyFilter()}
                      bind:value={tagFilter}
                    />
                  </th>
                  <th
                    class="px-5 py-3 align-middle font-medium"
                    aria-sort={ariaSort(sortDirection(sort, "size"))}
                  >
                    <TableSortButton
                      label={m.admin_registry_colSize()}
                      direction={sortDirection(sort, "size")}
                      onclick={() => (sort = toggleSort(sort, "size"))}
                    />
                  </th>
                  <th class="px-5 py-3 align-middle font-medium">
                    <TableTextColumnFilter
                      label={m.admin_registry_colDigest()}
                      filterLabel={m.admin_registry_filterDigest()}
                      inputId={`registry-${repo.repo}-digest-filter`}
                      applyLabel={m.common_applyFilter()}
                      bind:value={digestFilter}
                    />
                  </th>
                  <th class="px-5 py-3 text-right align-middle font-medium">
                    {m.admin_registry_colActions()}
                  </th>
                </tr>
              </thead>
              <tbody>
                {#each rows as t (t.tag)}
                  <tr class="border-b border-border-subtle last:border-b-0">
                    <td class="px-5 py-3 font-mono">{t.tag}</td>
                    <td class="px-5 py-3 text-muted-foreground">
                      {t.size === null ? "—" : formatBytes(t.size)}
                    </td>
                    <td class="px-5 py-3 font-mono text-caption text-muted-foreground">
                      {shortDigest(t.digest)}
                    </td>
                    <td class="px-5 py-3 text-right">
                      {#if t.digest}
                        <form
                          method="POST"
                          action="?/deleteTag"
                          use:enhance={() => deleteResult(repo.repo, t.tag)}
                        >
                          <input type="hidden" name="repo" value={repo.repo} />
                          <input type="hidden" name="digest" value={t.digest} />
                          <input type="hidden" name="tag" value={t.tag} />
                          <Tooltip
                            content={m.admin_registry_deleteTag()}
                            onclick={(e) =>
                              requestConfirm(e, {
                                title: m.admin_registry_deleteConfirmTitle(),
                                message: `${m.admin_registry_deleteConfirm({ repo: repo.repo, tag: t.tag })} ${m.admin_registry_sharedDigestWarning()}`,
                                confirmText: m.admin_registry_deleteTag(),
                                variant: "danger",
                              })}
                          >
                            {#snippet child({ props })}
                              <Button
                                {...props}
                                type="submit"
                                variant="ghost"
                                size="icon"
                                class="text-destructive hover:bg-transparent hover:text-destructive"
                                aria-label={m.admin_registry_deleteTag()}
                              >
                                <Trash2 aria-hidden="true" class="size-4" />
                              </Button>
                            {/snippet}
                          </Tooltip>
                        </form>
                      {:else}
                        <span class="text-caption text-muted-foreground">—</span>
                      {/if}
                    </td>
                  </tr>
                {/each}
                {#if rows.length === 0}
                  <tr>
                    <td
                      colspan="4"
                      class="px-5 py-8 text-center text-caption text-muted-foreground"
                    >
                      {m.common_noMatches()}
                    </td>
                  </tr>
                {/if}
              </tbody>
            </table>
          </div>
        {/if}
      </Card>
    {/each}
  {/if}
</PageContainer>

<ConfirmDialog
  open={pending !== null}
  title={pending?.title ?? ""}
  message={pending?.message ?? ""}
  confirmText={pending?.confirmText ?? m.common_confirm()}
  variant={pending?.variant ?? "default"}
  onconfirm={runConfirm}
  oncancel={() => (pending = null)}
/>
