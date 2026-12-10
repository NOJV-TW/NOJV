<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { createDocumentMouseDrag, submissionContextBadge } from "../editors/editor-bindings";
  import {
    MAX_SUBMISSION_BODY_BYTES,
    sourceExtensions,
    type Language,
    type SubmissionContext,
    type SubmissionResult,
  } from "@nojv/core";
  import type {
    ProblemDetail,
    ProblemSubmissionEntry,
    ProblemTestcaseSetSummary,
  } from "#lib/types/index.js";
  import ProblemLeftPanel, {
    type ProblemWorkspaceTimer,
  } from "../layouts/ProblemLeftPanel.svelte";
  import AdvancedUploader, { type StagedFile } from "./AdvancedUploader.svelte";
  import AdvancedFileManager from "./AdvancedFileManager.svelte";
  import {
    buildSubmissionBody,
    SubmissionRequestError,
  } from "#lib/services/submission-service.js";
  import {
    submitProblem,
    watchProblemSubmissions,
    applySubmissionState,
    mergeSubmissionEntries,
  } from "#lib/services/problem-submission.js";
  import { messageForSubmitError } from "#lib/services/submission-error.js";
  import { toasts } from "#lib/stores/toast.js";

  interface Props {
    context: SubmissionContext;
    backLink?:
      | { href: string; type: "assignment" | "contest" | "exam" | "virtual" | "problems" }
      | undefined;
    canRejudge?: boolean;
    canViewEditorials?: boolean;
    postsEnabled?: boolean;
    dailyAttempts?: { used: number; max: number | null; resetMinuteOfDay: number } | undefined;
    initialSubmissions?: ProblemSubmissionEntry[];
    problem: ProblemDetail;
    requiredPaths?: string[];
    testcaseSets?: ProblemTestcaseSetSummary[];
    workspaceTimer?: ProblemWorkspaceTimer | undefined;
  }

  let {
    context,
    backLink,
    canRejudge = false,
    canViewEditorials = false,
    postsEnabled = false,
    dailyAttempts,
    initialSubmissions,
    problem,
    requiredPaths = [],
    testcaseSets = [],
    workspaceTimer,
  }: Props = $props();

  let submissions = $state<ProblemSubmissionEntry[]>(untrack(() => initialSubmissions) ?? []);

  const watchedIds = $derived(
    submissions.flatMap((entry) => (entry.id ? [entry.id] : [])).join(","),
  );
  $effect(() =>
    watchProblemSubmissions(watchedIds ? watchedIds.split(",") : [], (operation) => {
      const index = submissions.findIndex((entry) => entry.id === operation.submissionId);
      if (index >= 0) submissions[index] = applySubmissionState(submissions[index]!, operation);
    }),
  );
  const newSubmissionCount = $derived(
    (initialSubmissions ?? []).filter(
      (entry) => !submissions.some((current) => current.id === entry.id),
    ).length,
  );
  let historyRevision = $state(0);
  function showLatestSubmissions() {
    submissions = [...(initialSubmissions ?? [])];
    historyRevision++;
  }
  $effect(() => {
    if (initialSubmissions)
      submissions = mergeSubmissionEntries(
        untrack(() => submissions),
        initialSubmissions,
      );
  });

  let contextBadge = $derived(submissionContextBadge(context));

  function handleSubmissionComplete(
    submissionId: string,
    result: SubmissionResult,
    language: string,
    sourceCode: string,
    submittedAt: string,
  ) {
    const index = submissions.findIndex((entry) => entry.id === submissionId);
    if (index >= 0) {
      submissions[index] = { ...submissions[index]!, sourceCode };
      return;
    }
    submissions = [
      {
        id: submissionId,
        language,
        status: result.verdict,
        judgeGeneration: 0,
        updatedAt: "1970-01-01T00:00:00.000Z",
        result,
        sourceCode,
        submittedAt,
        context: context.type,
      },
      ...submissions,
    ];
  }

  function handleSubmissionDispatched(
    submissionId: string,
    language: string,
    submittedAt: string,
  ) {
    submissions = [
      {
        id: submissionId,
        language,
        status: "queued",
        judgeGeneration: 0,
        updatedAt: "1970-01-01T00:00:00.000Z",
        submittedAt,
        context: context.type,
      },
      ...submissions,
    ];
  }

  let leftPanelWidth = $state(42);
  let isResizing = $state(false);

  let resizeContainer: HTMLElement | null = null;
  const resizeDrag = createDocumentMouseDrag({
    cursor: "col-resize",
    onStart: () => (isResizing = true),
    onMove: (event) => {
      if (!resizeContainer) return;
      const rect = resizeContainer.getBoundingClientRect();
      const pct = ((event.clientX - rect.left) / rect.width) * 100;
      leftPanelWidth = Math.max(20, Math.min(80, pct));
    },
    onEnd: () => {
      isResizing = false;
      resizeContainer = null;
    },
  });

  function startResize(event: MouseEvent) {
    resizeContainer = (event.currentTarget as HTMLElement).parentElement;
    if (resizeContainer) resizeDrag.start(event);
  }

  let staged = $state<StagedFile | null>(null);
  let stagingError = $state<string | null>(null);
  let isSubmitting = $state(false);
  let submitError = $state<string | null>(null);

  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
    resizeDrag.dispose();
  });

  function clearStaged() {
    staged = null;
    stagingError = null;
    submitError = null;
  }

  function inferUploadLanguage(paths: string[]): Language {
    for (const path of paths) {
      const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
      const match = Object.entries(sourceExtensions).find(([, e]) => e === ext);
      if (match) return match[0] as Language;
    }
    return "cpp";
  }

  async function handleSubmit() {
    if (!staged || isSubmitting) return;
    isSubmitting = true;
    submitError = null;

    const uploadLanguage = inferUploadLanguage([
      ...requiredPaths,
      ...staged.sourceFiles.map((f) => f.path),
    ]);
    const placeholderSource = "// advanced-mode upload";

    const body = buildSubmissionBody({
      context,
      language: uploadLanguage,
      problemId: problem.id,
      sampleOnly: false,
      sourceCode: placeholderSource,
      sourceFiles: staged.sourceFiles,
    });
    const serializedBody = JSON.stringify(body);
    if (new TextEncoder().encode(serializedBody).byteLength > MAX_SUBMISSION_BODY_BYTES) {
      submitError =
        staged.kind === "zip"
          ? m.advancedMode_zipTooLarge({ max: MAX_SUBMISSION_BODY_BYTES / (1024 * 1024) })
          : m.advancedMode_fileTooLarge({ max: MAX_SUBMISSION_BODY_BYTES / (1024 * 1024) });
      isSubmitting = false;
      return;
    }

    try {
      let submissionId: string | undefined;
      let submittedAt: string | undefined;
      const result = await submitProblem(
        {
          context,
          language: uploadLanguage,
          problemId: problem.id,
          sampleOnly: false,
          sourceCode: placeholderSource,
          sourceFiles: staged.sourceFiles,
        },
        {
          onDispatched: (dispatch) => {
            submissionId = dispatch.submissionId;
            submittedAt = dispatch.submittedAt;
            if (destroyed) return;
            handleSubmissionDispatched(
              dispatch.submissionId,
              uploadLanguage,
              dispatch.submittedAt,
            );
          },
        },
      );

      if (destroyed || !result || !submissionId || !submittedAt) return;

      const previewSource = staged.sourceFiles
        .map((f) => `// --- ${f.path} ---\n${f.content}`)
        .join("\n\n");
      handleSubmissionComplete(
        submissionId,
        result,
        uploadLanguage,
        previewSource,
        submittedAt,
      );
      staged = null;
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
      const message =
        err instanceof SubmissionRequestError
          ? messageForSubmitError(err)
          : err instanceof Error
            ? err.message
            : m.editor_submitFailed();
      submitError = message;
      toasts.error(message);
    } finally {
      isSubmitting = false;
    }
  }
</script>

<div
  class="flex w-full shrink-0 flex-col overflow-hidden bg-card"
  style="width: {leftPanelWidth}%"
>
  <ProblemLeftPanel
    {newSubmissionCount}
    {historyRevision}
    onShowLatest={showLatestSubmissions}
    {context}
    {backLink}
    {canRejudge}
    {canViewEditorials}
    {postsEnabled}
    {dailyAttempts}
    bind:submissions
    {problem}
    {testcaseSets}
    {workspaceTimer}
  />
</div>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="group hidden w-2 shrink-0 cursor-col-resize items-stretch justify-center outline-none lg:flex"
  role="separator"
  aria-orientation="vertical"
  aria-label={m.common_resizePanels()}
  aria-valuemin={20}
  aria-valuemax={80}
  aria-valuenow={Math.round(leftPanelWidth)}
  tabindex="0"
  onmousedown={startResize}
  onkeydown={(e) => {
    if (e.key === "ArrowLeft") leftPanelWidth = Math.max(20, leftPanelWidth - 2);
    if (e.key === "ArrowRight") leftPanelWidth = Math.min(80, leftPanelWidth + 2);
  }}
>
  <span
    aria-hidden="true"
    class="w-px transition-colors duration-fast {isResizing
      ? 'bg-primary'
      : 'bg-transparent group-hover:bg-primary/60 group-focus-visible:bg-primary/60'}"
  ></span>
</div>

<div class="hidden flex-1 flex-col overflow-hidden lg:flex">
  <div
    class="flex h-full flex-col overflow-hidden rounded-lg border border-border bg-[color:var(--color-panel)]"
  >
    <div
      class="flex h-11 items-center justify-between border-b border-border-subtle bg-muted/40 px-3"
    >
      <div class="flex items-center gap-3">
        <span class="text-caption font-semibold text-foreground/70">&lt;/&gt;</span>
        <span class="rounded-full bg-info/15 px-2.5 py-0.5 text-caption font-medium text-info">
          {m.advancedMode_badge()}
        </span>
      </div>
      {#if contextBadge === "contest"}
        <span
          class="rounded-full bg-warning/15 px-2.5 py-0.5 text-caption font-medium text-warning"
        >
          {m.editor_contestMode()}
        </span>
      {:else if contextBadge === "assignment"}
        <span class="rounded-full bg-info/15 px-2.5 py-0.5 text-caption font-medium text-info">
          {m.editor_assignmentMode()}
        </span>
      {/if}
    </div>

    <div class="flex-1 overflow-y-auto p-6">
      <p class="text-body-sm leading-6 text-muted-foreground">
        {m.advancedMode_uploadInstructions()}
      </p>
      <AdvancedUploader
        inputId={`advanced-upload-${problem.id}`}
        bind:staged
        {requiredPaths}
        onStagingError={(msg) => {
          stagingError = msg;
          submitError = null;
        }}
      />

      {#if stagingError}
        <div
          role="alert"
          class="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-body-sm text-destructive"
          data-testid="advanced-staging-error"
        >
          {stagingError}
        </div>
      {/if}

      {#if submitError}
        <div
          role="alert"
          class="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-body-sm text-destructive"
        >
          {submitError}
        </div>
      {/if}
    </div>

    <AdvancedFileManager
      {staged}
      {isSubmitting}
      onClear={clearStaged}
      onSubmit={() => void handleSubmit()}
    />
  </div>
</div>
