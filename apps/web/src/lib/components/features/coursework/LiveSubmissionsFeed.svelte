<script lang="ts">
  import { createSubmissionHistory } from "#lib/services/submission-history.svelte.js";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { m } from "#lib/paraglide/messages.js";
  import { formatDateTime } from "#lib/utils/datetime.js";
  import { formatVerdictLabel } from "#lib/utils/verdict-style.js";
  import TableSelectColumnFilter from "#lib/components/primitives/ui/TableSelectColumnFilter.svelte";
  import TableSortButton from "#lib/components/primitives/ui/TableSortButton.svelte";
  import TableTextColumnFilter from "#lib/components/primitives/ui/TableTextColumnFilter.svelte";
  import VerdictBadge from "#lib/components/primitives/ui/VerdictBadge.svelte";
  import {
    ariaSort,
    sortDirection,
    toggleSort,
    type TableSort,
  } from "#lib/utils/table-sort.js";
  import { isSubmissionPending, languageLabel, type Language } from "@nojv/core";
  import {
    parseSubmissionHistoryFilters,
    submissionHistoryReturnTo,
    submissionHistoryUrl,
    type SubmissionHistoryFilters,
  } from "#lib/utils/submission-history.js";

  interface SubmissionRow {
    id: string;
    createdAt: string;
    ipAddress: string | null;
    language: Language;
    score: number | null;
    status: string;
    problem: { id: string; title: string };
    user: { id: string; name: string; username: string | null } | null;
  }

  interface Props {
    rows: SubmissionRow[];
    scope: { context: "assignment" | "exam" | "contest"; id: string };
    visibleCount?: number;
    totalCount?: number;
  }

  let {
    rows,
    scope,
    visibleCount = $bindable(rows.length),
    totalCount = $bindable(rows.length),
  }: Props = $props();
  const initialFilters = parseSubmissionHistoryFilters(new URL(page.url.href));
  let verdictFilter = $state(initialFilters.verdict);
  let languageFilter = $state(initialFilters.language);
  let problemFilter = $state(initialFilters.problem);
  let userFilter = $state(initialFilters.user);
  let ipFilter = $state(initialFilters.ip);
  let sort = $state<TableSort<"createdAt" | "score">>({
    key: initialFilters.sort === "score" ? "score" : "createdAt",
    direction: initialFilters.order === "asc" ? "asc" : "desc",
  });

  const history = createSubmissionHistory<SubmissionRow>(
    () => {
      const query = new URLSearchParams(scope);
      if (verdictFilter) query.set("status", verdictFilter);
      if (languageFilter) query.set("language", languageFilter);
      if (problemFilter) query.set("filterProblemId", problemFilter);
      if (userFilter) query.set("userSearch", userFilter);
      if (ipFilter) query.set("ipSearch", ipFilter);
      if (sort.key !== "createdAt") query.set("sort", sort.key);
      if (sort.direction !== "desc") query.set("order", sort.direction);
      return query.toString();
    },
    () => rows,
  );
  const liveRows = $derived(history.items);

  const verdicts = $derived([...new Set(liveRows.map((row) => row.status))].sort());
  const languages = $derived([...new Set(liveRows.map((row) => row.language))].sort());
  const problems = $derived.by(() => {
    const unique = new Map(liveRows.map((row) => [row.problem.id, row.problem]));
    return [...unique.values()].sort((a, b) => a.title.localeCompare(b.title));
  });
  const filteredRows = $derived(liveRows);
  $effect(() => {
    visibleCount = filteredRows.length;
    totalCount = history.totalCount;
  });

  function currentFilters(): SubmissionHistoryFilters {
    return {
      user: userFilter,
      ip: ipFilter,
      problem: problemFilter,
      language: languageFilter,
      verdict: verdictFilter,
      sort: sort.key === "createdAt" ? "" : sort.key,
      order: sort.direction === "desc" ? "" : sort.direction,
    };
  }

  $effect(() => {
    if (typeof window === "undefined") return;
    const currentUrl = new URL(window.location.href);
    const nextUrl = submissionHistoryUrl(currentUrl, currentFilters());
    const currentPath = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
    const nextPath = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
    if (currentPath !== nextPath) {
      goto(nextPath, { shallow: true, replace: true });
    }
  });

  function openSubmission(id: string) {
    const returnTo = submissionHistoryReturnTo(new URL(window.location.href), currentFilters());
    void goto(`/submissions/${id}?${new URLSearchParams({ returnTo }).toString()}`);
  }

  function handleRowKeydown(event: KeyboardEvent, id: string) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    openSubmission(id);
  }
</script>

{#if history.newCount > 0}
  <button
    type="button"
    class="m-4 rounded-md border border-primary px-4 py-2 text-body-sm"
    onclick={history.showLatest}
  >
    {m.submissions_newRecords({ count: history.newCount })}
  </button>
{/if}
{#if history.failed}
  <button type="button" class="m-4 text-destructive" onclick={history.retry}>
    {m.submissions_loadFailed()}
    {m.common_retry()}
  </button>
{/if}
{#if liveRows.length === 0 && !verdictFilter && !languageFilter && !problemFilter && !userFilter && !ipFilter}
  <div class="px-6 py-14 text-center text-body-sm text-muted-foreground">
    {m.liveSubmissions_empty()}
  </div>
{:else}
  <div class="overflow-x-auto">
    <table class="w-full text-body-sm">
      <thead
        class="bg-muted/40 font-mono text-micro uppercase tracking-wider text-muted-foreground"
      >
        <tr>
          <th
            class="px-4 py-3 text-left align-middle font-medium"
            aria-sort={ariaSort(sortDirection(sort, "createdAt"))}
          >
            <TableSortButton
              label={m.admin_submissions_colTime()}
              direction={sortDirection(sort, "createdAt")}
              onclick={() => (sort = toggleSort(sort, "createdAt"))}
            />
          </th>
          <th class="px-3 py-3 text-left align-middle font-medium">
            <TableTextColumnFilter
              label={m.admin_submissions_colUser()}
              filterLabel={m.submissions_filterUser()}
              inputId="live-submissions-user-search"
              applyLabel={m.common_applyFilter()}
              bind:value={userFilter}
            />
          </th>
          <th class="px-2 py-3 text-left align-middle font-medium">
            <TableSelectColumnFilter
              label={m.admin_submissions_colProblem()}
              filterLabel={m.submissions_filterProblem()}
              options={problems.map((problem) => ({
                value: problem.id,
                label: problem.title,
              }))}
              bind:value={problemFilter}
            />
          </th>
          <th class="px-2 py-3 text-left align-middle font-medium">
            <TableSelectColumnFilter
              label={m.liveSubmissions_language()}
              filterLabel={m.submissions_filterLanguage()}
              options={languages.map((value) => ({ value, label: languageLabel(value) }))}
              bind:value={languageFilter}
            />
          </th>
          <th class="px-3 py-3 text-left align-middle font-medium">
            <TableTextColumnFilter
              label={m.liveSubmissions_ipAddress()}
              filterLabel={m.submissions_filterIp()}
              inputId="live-submissions-ip-search"
              applyLabel={m.common_applyFilter()}
              bind:value={ipFilter}
            />
          </th>
          <th class="px-2 py-3 text-left align-middle font-medium">
            <TableSelectColumnFilter
              label={m.admin_submissions_colVerdict()}
              filterLabel={m.submissions_filterVerdict()}
              options={verdicts.map((value) => ({
                value,
                label: formatVerdictLabel(value),
              }))}
              bind:value={verdictFilter}
            />
          </th>
          <th
            class="px-4 py-3 text-right align-middle font-medium"
            aria-sort={ariaSort(sortDirection(sort, "score"))}
          >
            <TableSortButton
              label={m.admin_submissions_colScore()}
              direction={sortDirection(sort, "score")}
              onclick={() => (sort = toggleSort(sort, "score"))}
              class="ml-0 -mr-1"
            />
          </th>
        </tr>
      </thead>
      <tbody>
        {#if filteredRows.length === 0}
          <tr class="border-t border-border-subtle">
            <td class="px-6 py-14 text-center text-muted-foreground" colspan="7">
              {m.submissions_noMatches()}
            </td>
          </tr>
        {:else}
          {#each filteredRows as row (row.id)}
            <tr
              class="cursor-pointer border-t border-border-subtle transition-colors hover:bg-muted/25 focus-visible:bg-muted/25 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-primary"
              role="link"
              tabindex="0"
              onclick={() => openSubmission(row.id)}
              onkeydown={(event) => handleRowKeydown(event, row.id)}
            >
              <td
                class="whitespace-nowrap px-4 py-3 font-mono text-caption text-muted-foreground"
              >
                {formatDateTime(row.createdAt)}
              </td>
              <td class="px-3 py-3">
                <div class="font-medium">{row.user?.name ?? "—"}</div>
                <div class="font-mono text-micro text-muted-foreground">
                  {row.user?.username ?? "—"}
                </div>
              </td>
              <td class="px-3 py-3">
                <span class="font-medium">{row.problem.title}</span>
              </td>
              <td
                class="whitespace-nowrap px-3 py-3 font-mono text-caption text-muted-foreground"
              >
                {languageLabel(row.language)}
              </td>
              <td
                class="whitespace-nowrap px-3 py-3 font-mono text-caption text-muted-foreground"
              >
                {row.ipAddress ?? "—"}
              </td>
              <td class="px-3 py-3"><VerdictBadge verdict={row.status} /></td>
              <td class="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                {isSubmissionPending(row.status) ? "—" : row.score}
              </td>
            </tr>
          {/each}
        {/if}
      </tbody>
    </table>
  </div>
{/if}

{#if history.totalPages > 1}
  <nav class="flex items-center justify-center gap-2 p-4" aria-label={m.problems_pagination()}>
    <button
      type="button"
      disabled={history.page === 1 || history.loading}
      onclick={() => history.goToPage(history.page - 1)}
    >
      {m.submissions_previous()}
    </button>
    {#each Array.from({ length: Math.min(5, history.totalPages) }, (_, i) => Math.min(Math.max(1, history.page - 2), Math.max(1, history.totalPages - 4)) + i) as number}
      <button
        type="button"
        class="rounded-md px-3 py-2"
        aria-current={number === history.page ? "page" : undefined}
        disabled={history.loading}
        onclick={() => history.goToPage(number)}
      >
        {number}
      </button>
    {/each}
    <button
      type="button"
      disabled={history.page === history.totalPages || history.loading}
      onclick={() => history.goToPage(history.page + 1)}
    >
      {m.submissions_next()}
    </button>
  </nav>
{/if}
