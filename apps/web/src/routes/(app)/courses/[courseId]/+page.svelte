<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import {
    ArrowRight,
    CalendarClock,
    ClipboardList,
    Megaphone,
    Pencil,
    Pin,
    Plus,
    Trash2,
  } from "@lucide/svelte";
  import { enhance } from "$app/forms";
  import { m } from "#lib/paraglide/messages.js";
  import { toasts } from "#lib/stores/toast.js";
  import AssessmentRow from "#lib/components/features/coursework/AssessmentRow.svelte";
  import Countdown from "#lib/components/primitives/visual/Countdown.svelte";
  import { assignmentTiming } from "#lib/utils/assignment-timing.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import ConfirmDialog from "#lib/components/primitives/ui/ConfirmDialog.svelte";
  import CourseAnnouncementDialog from "#lib/components/features/course/CourseAnnouncementDialog.svelte";
  import AnnouncementViewDialog from "#lib/components/features/announcement/AnnouncementViewDialog.svelte";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import { formatDate } from "#lib/utils/datetime.js";
  import { markdownToPlainText } from "@nojv/core";
  import type { PageData } from "./$types";

  let { data }: { data: PageData } = $props();

  const { course, isManager, canEdit, announcements, assignments, exams, totalStudents } =
    $derived(data);

  type AnnouncementRow = (typeof announcements)[number];

  let dialogOpen = $state(false);
  let dialogMode = $state<"create" | "edit">("create");
  let dialogInitial = $state<AnnouncementRow | null>(null);
  let pendingDeleteId = $state<string | null>(null);
  let viewingAnnouncement = $state<AnnouncementRow | null>(null);
  let viewOpen = $state(false);

  function openView(announcement: AnnouncementRow) {
    viewingAnnouncement = announcement;
    viewOpen = true;
  }

  function openCreate() {
    dialogMode = "create";
    dialogInitial = null;
    dialogOpen = true;
  }

  function openEdit(announcement: AnnouncementRow) {
    dialogMode = "edit";
    dialogInitial = announcement;
    dialogOpen = true;
  }

  let deleteFormEl: HTMLFormElement | undefined = $state();
  function confirmDelete() {
    deleteFormEl?.requestSubmit();
  }

  const examRowStatus = {
    draft: "draft",
    upcoming: "scheduled",
    running: "in_progress",
    ended: "ended",
  } as const;

  function scoringLabel(mode: "point_sum" | "problem_count"): string {
    return mode === "problem_count"
      ? m.courseOverview_scoringProblemCount()
      : m.courseOverview_scoringPointSum();
  }
</script>

<PageContainer class="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
  <section class="order-2">
    <header class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h2 class="flex items-center gap-2.5 text-title font-medium tracking-[-0.01em]">
        <span class="text-primary" aria-hidden="true">
          <Megaphone aria-hidden="true" class="h-5 w-5" />
        </span>
        {m.courseOverview_announcementsHeading()}
      </h2>
      {#if canEdit}
        <Button variant="outline" size="sm" onclick={openCreate}>
          <Plus aria-hidden="true" class="h-4 w-4" />
          {m.courseOverview_newAnnouncement()}
        </Button>
      {/if}
    </header>

    {#if announcements.length === 0}
      <div
        class="rounded-xl border border-dashed border-border px-6 py-8 text-center text-body-sm text-muted-foreground"
      >
        {m.courseOverview_noAnnouncements()}
      </div>
    {:else}
      <div class="space-y-3">
        {#each announcements as announcement (announcement.id)}
          <div
            class="cursor-pointer rounded-md border border-border bg-[color:var(--color-panel-strong)] px-4 py-3 backdrop-blur-sm transition-colors duration-fast ease-out-soft hover:bg-accent/40"
            onclick={() => openView(announcement)}
            onkeydown={(e) => {
              if (e.currentTarget !== e.target) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openView(announcement);
              }
            }}
            role="button"
            tabindex="0"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <h3
                  class="flex items-center gap-1.5 text-body-sm font-semibold text-foreground"
                >
                  {#if announcement.pinned}
                    <Pin
                      aria-hidden="true"
                      class="size-3.5 shrink-0 text-primary"
                      aria-label={m.admin_announcementsPinned()}
                    />
                  {/if}
                  <span class="truncate">{announcement.title}</span>
                </h3>
                {#if announcement.content}
                  <p class="mt-1 line-clamp-2 wrap-anywhere text-body-sm text-muted-foreground">
                    {markdownToPlainText(announcement.content)}
                  </p>
                {/if}
              </div>
              <div class="flex shrink-0 flex-col items-end gap-2">
                <time
                  class="text-caption text-muted-foreground tabular-nums"
                  datetime={announcement.createdAt}
                >
                  {formatDate(announcement.createdAt)}
                </time>
                {#if canEdit}
                  <div
                    class="flex items-center gap-1"
                    onclick={(e) => e.stopPropagation()}
                    role="presentation"
                  >
                    <form
                      method="POST"
                      action="?/togglePinAnnouncement"
                      use:enhance={() => {
                        return async ({ result, update }) => {
                          if (result.type === "failure") {
                            toasts.error(
                              typeof result.data?.error === "string"
                                ? result.data.error
                                : m.error_unexpected(),
                            );
                            return;
                          }
                          await update({ navigate: false });
                        };
                      }}
                    >
                      <input type="hidden" name="id" value={announcement.id} />
                      <Tooltip
                        content={announcement.pinned
                          ? m.admin_announcementsUnpin()
                          : m.admin_announcementsPin()}
                      >
                        {#snippet child({ props })}
                          <button
                            {...props}
                            type="submit"
                            class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent transition-colors duration-fast ease-out-soft {announcement.pinned
                              ? 'bg-transparent text-primary hover:bg-transparent hover:text-primary'
                              : 'bg-transparent text-muted-foreground hover:bg-transparent hover:text-foreground'}"
                            aria-label={announcement.pinned
                              ? m.admin_announcementsUnpin()
                              : m.admin_announcementsPin()}
                            aria-pressed={announcement.pinned}
                          >
                            <Pin aria-hidden="true" class="h-3.5 w-3.5" />
                          </button>
                        {/snippet}
                      </Tooltip>
                    </form>
                    <Tooltip
                      content={m.courseOverview_editAnnouncement()}
                      onclick={() => openEdit(announcement)}
                    >
                      {#snippet child({ props })}
                        <button
                          {...props}
                          type="button"
                          class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-transparent hover:text-foreground"
                          aria-label={m.courseOverview_editAnnouncement()}
                        >
                          <Pencil aria-hidden="true" class="h-3.5 w-3.5" />
                        </button>
                      {/snippet}
                    </Tooltip>
                    <Tooltip
                      content={m.common_delete()}
                      onclick={() => (pendingDeleteId = announcement.id)}
                    >
                      {#snippet child({ props })}
                        <button
                          {...props}
                          type="button"
                          class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-transparent hover:text-destructive"
                          aria-label={m.common_delete()}
                        >
                          <Trash2 aria-hidden="true" class="h-3.5 w-3.5" />
                        </button>
                      {/snippet}
                    </Tooltip>
                  </div>
                {/if}
              </div>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <div class="order-1 space-y-10">
    <section>
      <header class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 class="flex items-center gap-2.5 text-title font-medium tracking-[-0.01em]">
          <span class="text-primary" aria-hidden="true">
            <ClipboardList aria-hidden="true" class="h-5 w-5" />
          </span>
          {m.courseOverview_assignmentsHeading()}
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          {#if canEdit}
            <Button variant="outline" size="sm" href={`/courses/${course.id}/assignments/new`}>
              <Plus aria-hidden="true" class="h-4 w-4" />
              {m.courseOverview_newAssignment()}
            </Button>
          {/if}
          <a
            href={`/courses/${course.id}/assignments`}
            class="text-body-sm text-muted-foreground transition-colors duration-fast hover:text-foreground"
          >
            {m.courseOverview_viewAll()}
          </a>
        </div>
      </header>

      {#if assignments.length === 0}
        <div class="rounded-xl border border-dashed border-border px-6 py-8 text-center">
          <p class="text-body-sm text-muted-foreground">{m.courseOverview_noAssignments()}</p>
          {#if !isManager}
            <Button variant="outline" size="sm" href="/problems" class="mt-4">
              {m.courseOverview_noAssignmentsPracticeCta()}
              <ArrowRight aria-hidden="true" class="h-4 w-4" />
            </Button>
          {/if}
        </div>
      {:else}
        <div class="grid gap-3">
          {#each assignments as assignment (assignment.id)}
            {@const schedule = assignmentTiming(assignment)}
            <AssessmentRow
              href={`/assignments/${assignment.id}`}
              kind="assignment"
              typeLabel={m.assignmentDetail_typeLabel()}
              context={isManager
                ? assignment.classStats && schedule.status !== "draft"
                  ? `${m.courseOverview_problemCount({ count: assignment.problemCount })} · ${m.results_submittedLabel()} ${assignment.classStats.submittedUsers}/${assignment.classStats.totalStudents}`
                  : m.courseOverview_problemCount({ count: assignment.problemCount })
                : undefined}
              title={assignment.title}
              status={schedule.status}
              startsAt={assignment.opensAt}
              endsAt={assignment.closesAt}
              timingLabel={schedule.target ? schedule.label : undefined}
              footLabel={schedule.status === "draft" || schedule.status === "not_started"
                ? undefined
                : assignment.classStats
                  ? m.results_avgLabel()
                  : assignment.myStatus
                    ? m.courseOverview_scoreCaption()
                    : undefined}
            >
              {#snippet timing()}
                {#if schedule.target}
                  <Countdown iso={schedule.target} isCompact />
                {/if}
              {/snippet}
              {#snippet foot()}
                {#if schedule.status === "draft"}
                  <span class="sr-only">{m.courseOverview_classStatsDraftHint()}</span>
                {:else if schedule.status === "not_started"}
                  <span class="sr-only">{m.courseOverview_classStatsUpcomingHint()}</span>
                {:else if assignment.classStats}
                  {assignment.classStats.avgScore ?? "—"}
                {:else if assignment.myStatus}
                  {assignment.myStatus.score} / {assignment.myStatus.totalPoints}
                {/if}
              {/snippet}
            </AssessmentRow>
          {/each}
        </div>
      {/if}
    </section>

    <section>
      <header class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 class="flex items-center gap-2.5 text-title font-medium tracking-[-0.01em]">
          <span class="text-primary" aria-hidden="true">
            <CalendarClock aria-hidden="true" class="h-5 w-5" />
          </span>
          {m.courseOverview_examsHeading()}
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          {#if canEdit}
            <Button variant="outline" size="sm" href={`/courses/${course.id}/exams/new`}>
              <Plus aria-hidden="true" class="h-4 w-4" />
              {m.courseOverview_newExam()}
            </Button>
          {/if}
          <a
            href={`/courses/${course.id}/exams`}
            class="text-body-sm text-muted-foreground transition-colors duration-fast hover:text-foreground"
          >
            {m.courseOverview_viewAll()}
          </a>
        </div>
      </header>

      {#if exams.length === 0}
        <div
          class="rounded-xl border border-dashed border-border px-6 py-8 text-center text-body-sm text-muted-foreground"
        >
          {m.courseOverview_noExams()}
        </div>
      {:else}
        <div class="grid gap-3">
          {#each exams as exam (exam.id)}
            <AssessmentRow
              href={`/exams/${exam.id}`}
              kind="exam"
              typeLabel={m.examDetail_typeLabel()}
              context={isManager
                ? `${m.courseOverview_problemCount({ count: exam.problemCount })} · ${scoringLabel(exam.scoringMode)}`
                : scoringLabel(exam.scoringMode)}
              title={exam.title}
              status={examRowStatus[exam.status]}
              startsAt={exam.startsAt}
              endsAt={exam.endsAt}
              timingLabel={exam.status === "upcoming"
                ? m.contestDetail_clockUntilStart()
                : exam.status === "running"
                  ? m.activityVisual_untilEnd()
                  : undefined}
              footLabel={exam.enteredCount !== null
                ? m.courseOverview_entered()
                : isManager && exam.status === "ended"
                  ? m.results_avgLabel()
                  : exam.myStatus
                    ? m.courseOverview_scoreCaption()
                    : undefined}
            >
              {#snippet timing()}
                {#if exam.status === "upcoming" && exam.startsAt}
                  <Countdown iso={exam.startsAt} isCompact />
                {:else if exam.status === "running" && exam.endsAt}
                  <Countdown iso={exam.endsAt} isCompact />
                {/if}
              {/snippet}
              {#snippet foot()}
                {#if exam.status === "draft"}
                  <span class="sr-only">{m.statusPill_exam_draft()}</span>
                {:else if exam.enteredCount !== null}
                  {exam.enteredCount}/{totalStudents}
                {:else if isManager && exam.status === "ended"}
                  {exam.avgScore ?? "—"}
                {:else if exam.myStatus}
                  {exam.myStatus.score} / {exam.myStatus.totalPoints}
                {/if}
              {/snippet}
            </AssessmentRow>
          {/each}
        </div>
      {/if}
    </section>
  </div>
</PageContainer>

<AnnouncementViewDialog bind:open={viewOpen} announcement={viewingAnnouncement} />

{#if canEdit}
  <CourseAnnouncementDialog bind:open={dialogOpen} mode={dialogMode} initial={dialogInitial} />

  <form
    bind:this={deleteFormEl}
    method="POST"
    action="?/deleteAnnouncement"
    use:enhance={() => {
      return async ({ result, update }) => {
        if (result.type === "failure") {
          toasts.error(
            typeof result.data?.error === "string" ? result.data.error : m.error_unexpected(),
          );
          return;
        }
        await update({ navigate: false });
        if (result.type === "success") pendingDeleteId = null;
      };
    }}
    class="hidden"
  >
    <input type="hidden" name="id" value={pendingDeleteId ?? ""} />
  </form>

  <ConfirmDialog
    open={pendingDeleteId !== null}
    title={m.common_delete()}
    message={m.admin_announcementsDeleteConfirm()}
    confirmText={m.common_delete()}
    variant="danger"
    onconfirm={confirmDelete}
    oncancel={() => (pendingDeleteId = null)}
  />
{/if}
