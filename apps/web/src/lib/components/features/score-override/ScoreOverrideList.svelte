<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { Pencil, Trash2 } from "@lucide/svelte";
  import { toasts } from "#lib/stores/toast.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import ConfirmDialog from "#lib/components/primitives/ui/ConfirmDialog.svelte";
  import TableSelectColumnFilter from "#lib/components/primitives/ui/TableSelectColumnFilter.svelte";
  import TableSortButton from "#lib/components/primitives/ui/TableSortButton.svelte";
  import TableTextColumnFilter from "#lib/components/primitives/ui/TableTextColumnFilter.svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { api } from "#lib/services/api.js";
  import { formatDateTime } from "#lib/utils/datetime.js";
  import {
    ariaSort,
    sortDirection,
    sortRows,
    toggleSort,
    type TableSort,
  } from "#lib/utils/table-sort.js";
  import type { OverrideRow, ProblemOption, StudentOption } from "./ScoreOverrideForm.svelte";

  export interface OverrideListRow extends OverrideRow {
    updatedAt: string;
    createdByUserId: string | null;
    updatedByUserId: string | null;
  }

  interface Props {
    rows: OverrideListRow[];
    students: StudentOption[];
    problems: ProblemOption[];
    onedit: (row: OverrideListRow) => void;
    ondelete: () => void;
  }

  let { rows, students, problems, onedit, ondelete }: Props = $props();

  const studentById = $derived(new Map(students.map((s) => [s.rowId, s])));
  const problemById = $derived(new Map(problems.map((p) => [p.id, p])));

  let pendingDeleteId = $state<string | null>(null);
  let deleting = $state(false);
  let studentFilter = $state("");
  let problemFilter = $state("");
  let sort = $state<TableSort<"score" | "updated">>({ key: "updated", direction: "desc" });

  const visibleRows = $derived(sortRows(rows.filter(matches), sort.direction, sortValue));

  function studentLabel(rowId: string | null): string {
    if (rowId === null) return "—";
    const s = studentById.get(rowId);
    if (!s) return rowId;
    return s.username ? `${s.name} (${s.username})` : s.name;
  }

  function problemTitle(problemId: string): string {
    return problemById.get(problemId)?.title ?? problemId;
  }

  function matches(row: OverrideListRow): boolean {
    const needle = studentFilter.trim().toLocaleLowerCase();
    return (
      studentLabel(row.courseMembershipId).toLocaleLowerCase().includes(needle) &&
      (!problemFilter || row.problemId === problemFilter)
    );
  }

  function sortValue(row: OverrideListRow): number | string {
    return sort.key === "score" ? row.overrideScore : row.updatedAt;
  }

  async function confirmDelete() {
    if (!pendingDeleteId || deleting) return;
    deleting = true;
    const id = pendingDeleteId;
    try {
      await api.overrides.delete({ id });
      toasts.success(m.override_staff_toastDeleted());
      ondelete();
    } catch {
      toasts.error(m.override_staff_toastError());
    } finally {
      deleting = false;
      pendingDeleteId = null;
    }
  }
</script>

{#if rows.length === 0}
  <div
    class="rounded-md border border-dashed border-border-strong bg-[color:var(--color-panel)]/40 px-4 py-6 text-center text-caption text-muted-foreground"
  >
    {m.override_staff_emptyList()}
  </div>
{:else}
  <div class="overflow-hidden rounded-md border border-border">
    <table class="w-full text-body-sm">
      <thead class="bg-muted/40 text-caption uppercase tracking-wide text-muted-foreground">
        <tr>
          <th class="px-3 py-2 text-left font-medium">
            <TableTextColumnFilter
              label={m.override_staff_fieldStudent()}
              filterLabel={m.override_staff_fieldStudent()}
              inputId="override-student-filter"
              applyLabel={m.common_applyFilter()}
              bind:value={studentFilter}
            />
          </th>
          <th class="px-3 py-2 text-left font-medium">
            <TableSelectColumnFilter
              label={m.override_staff_fieldProblem()}
              filterLabel={m.override_staff_fieldProblem()}
              allLabel={m.problems_allProblems()}
              options={problems.map((p) => ({ value: p.id, label: p.title }))}
              bind:value={problemFilter}
            />
          </th>
          <th
            class="px-3 py-2 text-right font-medium"
            aria-sort={ariaSort(sortDirection(sort, "score"))}
          >
            <TableSortButton
              label={m.override_staff_fieldScore()}
              direction={sortDirection(sort, "score")}
              onclick={() => (sort = toggleSort(sort, "score"))}
              class="ml-0 -mr-1"
            />
          </th>
          <th class="px-3 py-2 text-left font-medium">
            {m.override_staff_fieldReason()}
          </th>
          <th
            class="px-3 py-2 text-left font-medium"
            aria-sort={ariaSort(sortDirection(sort, "updated"))}
          >
            <TableSortButton
              label={m.common_updatedAt()}
              direction={sortDirection(sort, "updated")}
              onclick={() => (sort = toggleSort(sort, "updated"))}
            />
          </th>
          <th class="px-3 py-2 text-right font-medium"></th>
        </tr>
      </thead>
      <tbody>
        {#each visibleRows as row (row.id)}
          <tr class="border-t border-border-subtle">
            <td class="px-3 py-2">{studentLabel(row.courseMembershipId)}</td>
            <td class="px-3 py-2">{problemTitle(row.problemId)}</td>
            <td class="px-3 py-2 text-right tabular-nums">{row.overrideScore}</td>
            <td class="px-3 py-2 text-muted-foreground" title={row.reason}>
              <span class="block max-w-[40ch] truncate">{row.reason}</span>
            </td>
            <td class="px-3 py-2 text-muted-foreground tabular-nums">
              {formatDateTime(row.updatedAt)}
            </td>
            <td class="px-3 py-2 text-right">
              <div class="inline-flex items-center gap-2">
                <Tooltip content={m.override_staff_editBtn()} onclick={() => onedit(row)}>
                  {#snippet child({ props })}
                    <Button
                      {...props}
                      variant="ghost"
                      size="icon"
                      type="button"
                      aria-label={m.override_staff_editBtn()}
                      class="hover:bg-transparent"
                    >
                      <Pencil aria-hidden="true" class="size-4" />
                    </Button>
                  {/snippet}
                </Tooltip>
                <Tooltip
                  content={m.override_staff_deleteBtn()}
                  onclick={() => (pendingDeleteId = row.id)}
                >
                  {#snippet child({ props })}
                    <Button
                      {...props}
                      variant="ghost"
                      size="icon"
                      type="button"
                      aria-label={m.override_staff_deleteBtn()}
                      class="text-destructive hover:bg-transparent hover:text-destructive"
                    >
                      <Trash2 aria-hidden="true" class="size-4" />
                    </Button>
                  {/snippet}
                </Tooltip>
              </div>
            </td>
          </tr>
        {:else}
          <tr class="border-t border-border-subtle">
            <td colspan="6" class="px-3 py-6 text-center text-muted-foreground">
              {m.common_noMatches()}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<ConfirmDialog
  open={pendingDeleteId !== null}
  title={m.override_staff_deleteConfirm()}
  message=""
  confirmText={m.override_staff_deleteBtn()}
  cancelText={m.rejudge_dialog_cancelBtn()}
  variant="danger"
  onconfirm={confirmDelete}
  oncancel={() => (pendingDeleteId = null)}
/>
