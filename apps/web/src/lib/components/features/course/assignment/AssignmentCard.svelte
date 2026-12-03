<script lang="ts" module>
  import type { courseDomain } from "@nojv/application";

  export type AssignmentRow = courseDomain.AssignmentsTopRow;
</script>

<script lang="ts">
  import { m } from "#lib/paraglide/messages.js";
  import Countdown from "#lib/components/primitives/visual/Countdown.svelte";
  import AssessmentRow from "#lib/components/features/coursework/AssessmentRow.svelte";
  import { assignmentTiming } from "#lib/utils/assignment-timing.js";

  interface Props {
    assignment: AssignmentRow;
    showStatusIcon?: boolean;
    delay?: number;
  }

  let { assignment, showStatusIcon = true, delay = 0 }: Props = $props();

  const schedule = $derived(assignmentTiming(assignment));
  const score = $derived(assignment.myStatus?.score ?? 0);
  const totalPoints = $derived(assignment.myStatus?.totalPoints ?? assignment.totalPoints);
  const isManagerRow = $derived(assignment.classStats !== null);
  const isDraft = $derived(assignment.status === "draft");
</script>

<AssessmentRow
  href={`/assignments/${assignment.id}`}
  kind="assignment"
  typeLabel={m.assignmentDetail_typeLabel()}
  context={assignment.courseTitle}
  title={assignment.title}
  status={schedule.status}
  timingLabel={schedule.target ? schedule.label : undefined}
  footLabel={isDraft
    ? undefined
    : isManagerRow
      ? m.results_avgLabel()
      : m.assignmentDetail_metaScore()}
  startsAt={assignment.opensAt}
  endsAt={assignment.closesAt}
  {showStatusIcon}
  {delay}
>
  {#snippet timing()}
    {#if schedule.target}
      <Countdown iso={schedule.target} isCompact />
    {/if}
  {/snippet}
  {#snippet foot()}
    {#if isDraft}
      <span class="sr-only">{m.statusPill_exam_draft()}</span>
    {:else if assignment.myStatus}
      {#if totalPoints != null}{score} / {totalPoints}{:else}{score}{/if}
    {:else if isManagerRow && assignment.classStats}
      {#if totalPoints != null}{assignment.classStats.avgScore} / {totalPoints}{:else}{assignment
          .classStats.avgScore}{/if}
    {:else}
      {totalPoints != null ? `— / ${totalPoints}` : "—"}
    {/if}
  {/snippet}
</AssessmentRow>
