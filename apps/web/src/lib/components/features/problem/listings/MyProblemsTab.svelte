<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { cn } from "#lib/utils/css.js";
  import { m } from "#lib/paraglide/messages.js";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import {
    ArrowDownNarrowWide,
    ArrowUpNarrowWide,
    Eye,
    FileCheck,
    FileCode,
    FilePenLine,
    Pencil,
    RotateCcw,
    Search,
    Tags,
    Trash2,
  } from "@lucide/svelte";
  import { Button, LinkButton } from "#lib/components/primitives/ui/button/index.js";
  import { Badge } from "#lib/components/primitives/ui/badge/index.js";
  import { Card } from "#lib/components/primitives/ui/card/index.js";
  import { Input } from "#lib/components/primitives/ui/input/index.js";
  import EmptyState from "#lib/components/primitives/ui/EmptyState.svelte";
  import type { ProblemDifficulty, ProblemType, ProblemVisibility } from "@nojv/core";
  import { difficultyClass, tagClass } from "#lib/utils/verdict-style.js";
  import { formatProblemDisplayName } from "#lib/utils/format-problem-display-name.js";
  import RejudgeDialog from "#lib/components/features/problem/admin/RejudgeDialog.svelte";
  import {
    difficulties,
    filterProblems,
    renderJudgeMethod,
    renderProblemType,
    type Difficulty,
  } from "../problem-display";

  export interface EditableProblemCard {
    difficulty: ProblemDifficulty;
    displayId: number | null;
    id: string;
    judgeType: string;
    type: ProblemType;
    status: string;
    tags: string[];
    title: string;
    visibility: ProblemVisibility;
    authorUsername?: string;
    adminMayPublish?: boolean;
  }

  interface Props {
    editableProblems: EditableProblemCard[];
    deletingProblemId: string | null;
    isDeleting: boolean;
    onDeleteClick: (problemId: string) => void;
    emptyTitle?: string;
    showOwner?: boolean;
  }

  let {
    editableProblems,
    deletingProblemId,
    isDeleting,
    onDeleteClick,
    emptyTitle = m.problems_myProblemsEmpty(),
    showOwner = false,
  }: Props = $props();

  let currentUrl = $derived(new URL(page.url.href));
  let sortDirection = $derived<"asc" | "desc">(
    currentUrl.searchParams.get("sort") === "desc" ? "desc" : "asc",
  );

  let mineSearch = $state("");
  let mineDifficulty = $state<Difficulty>("all");
  let mineSelectedTags = $state<Set<string>>(new Set());
  let showMineCardTags = $state(false);
  let rejudgeProblemId = $state<string | null>(null);

  let mineAllTags = $derived([...new Set(editableProblems.flatMap((p) => p.tags))].sort());

  let mineFiltered = $derived(
    filterProblems(editableProblems, mineSearch, mineDifficulty, mineSelectedTags),
  );

  function toggleSort() {
    const params = new URLSearchParams(currentUrl.searchParams);
    if (sortDirection === "asc") params.set("sort", "desc");
    else params.delete("sort");
    const qs = params.toString();
    goto(qs ? `?${qs}` : "?", { reset: false });
  }

  function toggleMineTag(tag: string) {
    const next = new Set(mineSelectedTags);
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    mineSelectedTags = next;
  }

  function clearMineFilters() {
    mineSearch = "";
    mineDifficulty = "all";
    mineSelectedTags = new Set();
  }

  function closeRejudgeDialog(open: boolean) {
    if (!open) rejudgeProblemId = null;
  }
</script>

<div class="flex flex-col gap-3">
  <div class="relative">
    <Search
      class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      aria-hidden="true"
    />
    <Input
      class="pl-9 rounded-full"
      oninput={(e) => {
        mineSearch = (e.target as HTMLInputElement).value;
      }}
      placeholder={m.problems_searchProblems()}
      type="text"
      value={mineSearch}
    />
  </div>

  <div
    class="flex flex-wrap items-center gap-2"
    aria-label={m.problems_filterByDifficulty()}
    role="group"
  >
    <span class="text-caption font-medium text-muted-foreground">
      {m.common_difficulty()}:
    </span>
    {#each difficulties as d (d)}
      <button
        class="inline-flex items-center justify-center rounded-full border px-3 py-1 text-caption font-medium transition-[transform,box-shadow,background-color] duration-fast ease-out-soft pointer-coarse:min-h-11 {mineDifficulty ===
        d
          ? 'border-foreground bg-foreground text-background'
          : 'border-border hover:bg-[color:var(--color-panel)]'}"
        onclick={() => {
          mineDifficulty = d;
        }}
        type="button"
      >
        {d === "all" ? m.problems_allDifficulties() : d.charAt(0).toUpperCase() + d.slice(1)}
      </button>
    {/each}
    <Tooltip
      content={sortDirection === "asc" ? m.problems_sortAsc() : m.problems_sortDesc()}
      onclick={toggleSort}
    >
      {#snippet child({ props })}
        <button
          {...props}
          class="ml-auto inline-flex items-center justify-center rounded-full border border-border bg-[color:var(--color-panel)] p-1.5 text-muted-foreground transition-[transform,box-shadow,background-color,color] duration-fast ease-out-soft hover:-translate-y-0.5 hover:bg-accent hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          type="button"
          aria-label={sortDirection === "asc" ? m.problems_sortAsc() : m.problems_sortDesc()}
        >
          {#if sortDirection === "asc"}
            <ArrowUpNarrowWide class="size-4" aria-hidden="true" />
          {:else}
            <ArrowDownNarrowWide class="size-4" aria-hidden="true" />
          {/if}
        </button>
      {/snippet}
    </Tooltip>
    <button
      class="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-caption font-semibold text-primary transition-[transform,box-shadow,background-color] duration-fast ease-out-soft hover:-translate-y-0.5 hover:bg-primary/15 pointer-coarse:min-h-11"
      aria-pressed={showMineCardTags}
      onclick={() => {
        showMineCardTags = !showMineCardTags;
      }}
      type="button"
    >
      <Tags aria-hidden="true" class="size-3.5" />
      {showMineCardTags ? m.problems_hideMoreTags() : m.problems_showMoreTags()}
    </button>
  </div>

  {#if showMineCardTags && mineAllTags.length > 0}
    <div
      class="flex flex-wrap items-center gap-2"
      aria-label={m.problems_filterByTag()}
      role="group"
    >
      {#each mineAllTags as tag (tag)}
        <button
          class="inline-flex items-center justify-center rounded-full border px-3 py-1 text-caption font-medium transition-[transform,box-shadow,background-color] duration-fast ease-out-soft pointer-coarse:min-h-11 {mineSelectedTags.has(
            tag,
          )
            ? 'border-primary bg-primary/10 text-foreground'
            : 'border-border hover:bg-[color:var(--color-panel)]'}"
          onclick={() => toggleMineTag(tag)}
          type="button"
        >
          {tag}
        </button>
      {/each}
    </div>
  {/if}
</div>

<section class="grid gap-4">
  {#if editableProblems.length === 0}
    <EmptyState icon={FileCode} title={emptyTitle} />
  {:else if mineFiltered.length === 0}
    <div class="flex flex-col items-center gap-4 py-16">
      <EmptyState icon={Search} variant="minimal" title={m.problems_noResults()} class="py-0" />
      <Button variant="outline" size="sm" onclick={clearMineFilters}>
        {m.problems_clearFilters()}
      </Button>
    </div>
  {/if}
  {#each mineFiltered as problem (problem.id)}
    {@const titleHref =
      problem.status === "published"
        ? `/problems/${problem.id}`
        : `/problems/${problem.id}/edit`}
    {@const statusLabel =
      problem.status === "draft" ? m.problems_statusDraft() : m.audit_detailLifecyclePublish()}
    <Card
      variant="surface"
      size="lg"
      class={cn(
        "grid gap-x-8 gap-y-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_7rem_8rem_6rem_6rem_auto] sm:items-center",
        problem.status === "draft" && "border-dashed border-border-strong",
      )}
    >
      <div class="flex min-w-0 items-start gap-2">
        <span
          class="mt-1 shrink-0 {problem.status === 'draft' ? 'text-warning' : 'text-success'}"
          role="img"
          aria-label={statusLabel}
          title={statusLabel}
        >
          {#if problem.status === "draft"}
            <FilePenLine aria-hidden="true" class="size-4" />
          {:else}
            <FileCheck aria-hidden="true" class="size-4" />
          {/if}
        </span>
        <a
          href={titleHref}
          class="min-w-0 transition-[opacity] duration-fast ease-out-soft hover:opacity-80"
        >
          <h3 class="text-title font-semibold">{formatProblemDisplayName(problem)}</h3>
        </a>
        {#if showOwner && problem.authorUsername}
          <p class="mt-1 text-caption text-muted-foreground">
            {m.problems_problemAuthor()}: {problem.authorUsername}
          </p>
        {/if}
        {#if problem.tags.length > 0}
          <div class="mt-1.5 flex flex-wrap items-center gap-1">
            {#each problem.tags as tag (tag)}
              <span
                class="inline-flex items-center rounded-full border px-1.5 py-0.5 text-caption font-medium capitalize leading-none {tagClass()}"
              >
                {tag}
              </span>
            {/each}
          </div>
        {/if}
      </div>
      <div class="min-w-0 text-center">
        <p class="text-body-sm text-muted-foreground">{m.problemDetail_problemTypeTitle()}</p>
        <p class="mt-1 text-body font-semibold leading-tight">
          {renderProblemType(problem.type)}
        </p>
      </div>
      <div class="min-w-0 text-center">
        <p class="text-body-sm text-muted-foreground">{m.problemDetail_judgeMethodTitle()}</p>
        <p class="mt-1 text-body font-semibold leading-tight">
          {renderJudgeMethod(problem.type, problem.judgeType)}
        </p>
      </div>
      <div class="min-w-0 text-center">
        <p class="text-body-sm text-muted-foreground">{m.common_difficulty()}</p>
        <span
          class="mt-1 inline-flex max-w-full items-center rounded-full border px-2.5 py-0.5 text-caption font-semibold capitalize {difficultyClass(
            problem.difficulty,
          )}"
        >
          {problem.difficulty}
        </span>
      </div>
      <div class="flex justify-center">
        <Badge
          variant={problem.visibility === "public" ? "success" : "muted"}
          size="md"
          class="capitalize"
        >
          {problem.visibility}
        </Badge>
      </div>
      <div class="flex items-center gap-2">
        {#if problem.status !== "draft"}
          <Tooltip
            content={m.rejudge_problem_admin_button()}
            onclick={() => (rejudgeProblemId = problem.id)}
          >
            {#snippet child({ props })}
              <Button
                {...props}
                variant="ghost"
                size="icon"
                aria-label={m.rejudge_problem_admin_button()}
                class="hover:bg-transparent"
              >
                <RotateCcw class="size-4" aria-hidden="true" />
              </Button>
            {/snippet}
          </Tooltip>
        {/if}
        {#if problem.status === "draft"}
          <Tooltip content={m.problemDetail_previewProblem()}>
            {#snippet child({ props })}
              <LinkButton
                {...props}
                href={`/problems/${problem.id}`}
                variant="ghost"
                size="icon"
                aria-label={m.problemDetail_previewProblem()}
                class="hover:bg-transparent"
              >
                <Eye class="size-4" aria-hidden="true" />
              </LinkButton>
            {/snippet}
          </Tooltip>
        {/if}
        <Tooltip content={m.problemDetail_editProblem()}>
          {#snippet child({ props })}
            <LinkButton
              {...props}
              href={`/problems/${problem.id}/edit`}
              variant="ghost"
              size="icon"
              aria-label={m.problemDetail_editProblem()}
              class="hover:bg-transparent"
            >
              <Pencil class="size-4" aria-hidden="true" />
            </LinkButton>
          {/snippet}
        </Tooltip>
        {#if problem.status === "draft"}
          <Tooltip content={m.common_delete()} onclick={() => onDeleteClick(problem.id)}>
            {#snippet child({ props })}
              <Button
                {...props}
                variant="ghost"
                size="icon"
                aria-label={m.common_delete()}
                class="text-destructive hover:bg-transparent hover:text-destructive"
                disabled={isDeleting && deletingProblemId === problem.id}
              >
                <Trash2 class="size-4" aria-hidden="true" />
              </Button>
            {/snippet}
          </Tooltip>
        {/if}
      </div>
    </Card>
  {/each}
</section>

{#if rejudgeProblemId}
  <RejudgeDialog
    problemId={rejudgeProblemId}
    open={true}
    scope={{ type: "practice" }}
    onOpenChange={closeRejudgeDialog}
  />
{/if}
