<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { m } from "#lib/paraglide/messages.js";
  import {
    interactiveContestantSupported,
    type Language,
    type SubmissionContext,
    type SubmissionResult,
  } from "@nojv/core";
  import type { ProblemDetail } from "#lib/types/index.js";
  import EditorCore from "./EditorCore.svelte";
  import EditorBottomPanel from "./EditorBottomPanel.svelte";
  import StudentProblemView from "./StudentProblemView.svelte";
  import EditorTopBar from "./EditorTopBar.svelte";
  import EditorActionBar from "./EditorActionBar.svelte";
  import EditorResizeHandle from "./EditorResizeHandle.svelte";
  import ConfirmDialog from "#lib/components/primitives/ui/ConfirmDialog.svelte";
  import { type DraftContext } from "#lib/stores/code-draft.js";
  import { createServerDraftSync } from "#lib/services/draft-sync.js";
  import {
    bindEscapeToExitFullscreen,
    createDocumentMouseDrag,
    isSpecialEnvProblem,
    isWorkspaceProblem,
    normalizeEditorFontSize,
    readEditorFontSize,
    persistLanguage,
    persistEditorFontSize,
    workspaceDraftKey,
  } from "./editor-bindings";
  import { createDraftController } from "./use-draft.svelte";
  import { createEditorRunController } from "./use-editor-run.svelte";
  import { createWorkspaceFilesController } from "./use-workspace-files.svelte";
  import {
    browserToolchainPercent,
    preloadBrowserToolchain,
    prewarmBrowserLocalEngine,
    supportsBrowserLocalRun,
  } from "#lib/services/browser-local-run.js";
  import {
    prepareJudgeProgram,
    type JudgeProgramProgress,
    type PreparedJudgeProgram,
  } from "#lib/services/judge-program.js";

  interface Props {
    allowedLanguages?: Language[] | undefined;
    context: SubmissionContext;
    draftContext: DraftContext;
    initialLanguage?: Language | undefined;
    onSubmissionDispatched?:
      ((submissionId: string, language: string, submittedAt: string) => void) | undefined;
    onSubmissionComplete?:
      | ((
          submissionId: string,
          result: SubmissionResult,
          language: string,
          sourceCode: string,
          submittedAt: string,
        ) => void)
      | undefined;
    attemptsExhausted?: boolean | undefined;
    problem: ProblemDetail;
  }

  let {
    allowedLanguages,
    context,
    draftContext,
    initialLanguage,
    onSubmissionDispatched,
    onSubmissionComplete,
    attemptsExhausted = false,
    problem,
  }: Props = $props();
  const initialProblem = untrack(() => problem);

  let availableLanguages = $state<Language[]>([]);

  function resolveInitialLanguage(): Language {
    const base = initialLanguage ?? "cpp";
    if (allowedLanguages && allowedLanguages.length > 0 && !allowedLanguages.includes(base)) {
      return allowedLanguages[0]!;
    }
    return base;
  }

  let language = $state<Language>(resolveInitialLanguage());
  let fontSize = $state(readEditorFontSize());
  let drafts = $state({ ...initialProblem.starterByLanguage });
  let isFullscreen = $state(false);
  let toolchainPercent = $state<number | null>(null);
  let judgeProgramProgress = $state<JudgeProgramProgress | null>(null);
  let judgeProgramFailure = $state<Exclude<PreparedJudgeProgram, { ok: true }> | null>(null);
  let judgeProgramPreparation: Promise<PreparedJudgeProgram> | null = null;
  const judgeProgramAbort = new AbortController();
  onDestroy(() => judgeProgramAbort.abort());
  const judgeProgramMessages =
    initialProblem.judgeType === "interactive"
      ? {
          preparing: m.editor_interactorPreparing,
          build_failed: m.editor_interactorBuildFailed,
          load_failed: m.editor_interactorLoadFailed,
          unavailable: m.editor_interactorUnavailable,
        }
      : {
          preparing: m.editor_checkerPreparing,
          build_failed: m.editor_checkerBuildFailed,
          load_failed: m.editor_checkerLoadFailed,
          unavailable: m.editor_checkerUnavailable,
        };

  function prepareProblemJudgeProgram(): Promise<PreparedJudgeProgram> {
    judgeProgramPreparation ??= prepareJudgeProgram(
      {
        problemId: initialProblem.id,
        context: untrack(() => context),
        signal: judgeProgramAbort.signal,
      },
      (progress) => (judgeProgramProgress = progress),
    ).then((prepared) => {
      judgeProgramProgress = null;
      if (!prepared.ok) judgeProgramFailure = prepared;
      if (!prepared.ok && prepared.reason === "build_failed")
        runController.setBottomTab("result");
      return prepared;
    });
    return judgeProgramPreparation;
  }

  let isWorkspaceMode = $derived(isWorkspaceProblem(problem.type));
  let isSpecialEnv = $derived(isSpecialEnvProblem(problem.type));

  $effect(() => {
    const selected = language;
    if (testDisabledReason !== null || !supportsBrowserLocalRun(selected)) {
      toolchainPercent = null;
      return;
    }

    let active = true;
    const finish = () => {
      if (active) toolchainPercent = null;
    };
    const timer = window.setTimeout(() => {
      void prewarmBrowserLocalEngine().catch(() => undefined);
      preloadBrowserToolchain(selected, (progress) => {
        if (active) toolchainPercent = browserToolchainPercent(progress);
      }).then(finish, finish);
      if (initialProblem.judgeType !== "standard") void prepareProblemJudgeProgram();
    }, 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  });

  let workspaceFilesForLanguage = $derived(
    problem.workspaceFiles.filter((f) => f.language === language),
  );

  const serverSync = createServerDraftSync(
    untrack(() => context),
    initialProblem.id,
  );

  const workspaceFiles = createWorkspaceFilesController({
    problemId: initialProblem.id,
    initialFiles: initialProblem.workspaceFiles,
    filesForLanguage: () => workspaceFilesForLanguage,
    language: () => language,
    draftContext: () => draftContext,
    serverSync,
  });

  let resetConfirmOpen = $state(false);

  function handleReset() {
    resetConfirmOpen = true;
  }

  function confirmReset() {
    resetConfirmOpen = false;
    if (isWorkspaceMode) {
      workspaceFiles.resetCurrentLanguage();
    } else {
      drafts[language] = initialProblem.starterByLanguage[language] ?? "";
    }
  }

  $effect(() => {
    if (!isFullscreen) return;
    return bindEscapeToExitFullscreen(() => (isFullscreen = false));
  });

  $effect(() => {
    persistLanguage(language);
  });

  $effect(() => {
    persistEditorFontSize(fontSize);
  });

  const draftController = createDraftController({
    problemId: initialProblem.id,
    isWorkspaceMode: () => isWorkspaceMode,
    draftContext: () => draftContext,
    language: () => language,
    currentCode: () => drafts[language] ?? "",
    starterFor: (lang) => initialProblem.starterByLanguage[lang] ?? "",
    applyCode: (lang, code) => (drafts[lang] = code),
    serverSync,
  });

  $effect(() => {
    void language;
    void draftController.hydrate();
  });

  $effect(() => {
    void drafts[language];
    draftController.scheduleAutosave();
  });

  $effect(() => () => {
    draftController.dispose();
    serverSync.dispose();
  });

  $effect(() => {
    void language;
    workspaceFiles.resetSelectionForLanguage();
  });

  let hasSubmittableSource = $derived.by(() => {
    if (isWorkspaceMode) {
      return workspaceFilesForLanguage
        .filter((f) => f.visibility === "editable")
        .some(
          (f) =>
            (workspaceFiles.drafts[workspaceDraftKey(f.language, f.path)] ?? f.content).trim()
              .length > 0,
        );
    }
    return (drafts[language] ?? "").trim().length > 0;
  });

  const runController = createEditorRunController({
    problemId: initialProblem.id,
    initialSamples: initialProblem.samples,
    language: () => language,
    isWorkspaceMode: () => isWorkspaceMode,
    isSpecialEnv: () => isSpecialEnv,
    judgeType: () => initialProblem.judgeType,
    judgeConfig: () => initialProblem.judgeConfig,
    timeLimitMs: initialProblem.timeLimitMs,
    memoryLimitMb: initialProblem.memoryLimitMb,
    drafts: () => drafts,
    workspaceDrafts: () => workspaceFiles.drafts,
    workspaceFiles: () => workspaceFilesForLanguage,
    context: () => context,
    judgeProgram: prepareProblemJudgeProgram,
    onSubmissionDispatched: (id, lang, submittedAt) =>
      onSubmissionDispatched?.(id, lang, submittedAt),
    onSubmissionComplete: (id, result, lang, src, submittedAt) =>
      onSubmissionComplete?.(id, result, lang, src, submittedAt),
  });

  $effect(() => () => runController.markDestroyed());

  let testDisabledReason = $derived.by(() => {
    if (isSpecialEnv) return m.editor_testUnsupportedProblemType();
    if (problem.judgeType === "interactive" && !interactiveContestantSupported(language))
      return m.editor_testInteractiveLanguage();
    if (judgeProgramFailure) return judgeProgramMessages[judgeProgramFailure.reason]();
    return null;
  });

  let testToolchainPercent = $derived(
    toolchainPercent ??
      (judgeProgramProgress?.phase === "toolchain" ? judgeProgramProgress.percent : null),
  );
  let testPreparingLabel = $derived(
    judgeProgramProgress && judgeProgramProgress.phase !== "toolchain"
      ? judgeProgramMessages.preparing()
      : null,
  );

  function handleShortcut(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
    if (event.key.toLowerCase() === "s" && !isWorkspaceMode) {
      event.preventDefault();
      draftController.save();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!runController.isSubmitting && hasSubmittableSource) {
        isFullscreen = false;
        void runController.submit();
      }
    }
  }

  let bottomPanelHeight = $state(260);
  let outerContainer: HTMLDivElement = $state(null!);
  let isBottomResizing = $state(false);

  const bottomResize = createDocumentMouseDrag({
    cursor: "row-resize",
    onStart: () => (isBottomResizing = true),
    onMove: (event) => {
      const rect = outerContainer.getBoundingClientRect();
      const next = rect.bottom - event.clientY;
      bottomPanelHeight = Math.max(120, Math.min(rect.height * 0.8, next));
    },
    onEnd: () => (isBottomResizing = false),
  });
  onDestroy(bottomResize.dispose);
</script>

<svelte:window onkeydown={handleShortcut} />

<div
  bind:this={outerContainer}
  class={isFullscreen
    ? "fixed inset-0 z-50 flex flex-col overflow-hidden bg-[color:var(--color-background)]"
    : "flex h-full flex-col overflow-hidden bg-[color:var(--color-panel)]"}
>
  <EditorTopBar
    {language}
    {allowedLanguages}
    problemType={problem.type}
    workspaceFiles={problem.workspaceFiles}
    {context}
    {fontSize}
    {isFullscreen}
    onLanguageChange={(next) => (language = next)}
    onFontSizeChange={(next) => (fontSize = normalizeEditorFontSize(next))}
    onAvailableChange={(available) => (availableLanguages = available)}
    onReset={handleReset}
    onToggleFullscreen={() => (isFullscreen = !isFullscreen)}
  />

  <div class="relative min-h-0 flex-1">
    <EditorCore
      {language}
      {fontSize}
      {drafts}
      isHidden={isWorkspaceMode}
      onchange={(value) => (drafts[language] = value)}
    />
    {#if isWorkspaceMode}
      <StudentProblemView
        files={workspaceFilesForLanguage}
        {fontSize}
        selectedIndex={workspaceFiles.selectedIndex}
        selectedContent={workspaceFiles.selectedContent}
        onselect={(index) => workspaceFiles.select(index)}
        onfilechange={(value) => workspaceFiles.applyChange(value)}
      />
    {/if}
  </div>

  {#if runController.submitError}
    <div
      role="alert"
      class="shrink-0 bg-destructive/10 px-3 py-2 text-body-sm text-destructive"
    >
      {runController.submitError}
    </div>
  {/if}
  <EditorActionBar
    isRunning={runController.isRunning}
    toolchainPercent={testToolchainPercent}
    preparingLabel={testPreparingLabel}
    isSubmitting={runController.isSubmitting}
    {hasSubmittableSource}
    {attemptsExhausted}
    availableLanguageCount={availableLanguages.length}
    draftEnabled={draftController.enabled}
    isDirty={draftController.isDirty}
    saveFailed={draftController.saveFailed}
    lastSavedAt={draftController.currentLastSavedAt}
    cooldownUntil={runController.cooldownUntil}
    {testDisabledReason}
    onRun={() => void runController.run()}
    onSubmit={() => {
      isFullscreen = false;
      void runController.submit();
    }}
  />

  <EditorResizeHandle
    isResizing={isBottomResizing}
    height={bottomPanelHeight}
    onMouseDown={bottomResize.start}
    onHeightChange={(next) => (bottomPanelHeight = next)}
  />
  <div class="shrink-0" style="height: {bottomPanelHeight}px">
    <EditorBottomPanel
      bind:runCases={runController.panelRunCases}
      isReadOnly={isSpecialEnv}
      judgeType={problem.judgeType}
      interactionFormat={problem.interactionFormat}
      {testDisabledReason}
      judgeProgramDiagnostics={judgeProgramFailure?.reason === "build_failed"
        ? judgeProgramFailure.diagnostics
        : null}
      tab={runController.bottomTab}
      runResult={runController.runResult}
      runSource={runController.runSource}
      runStatus={runController.runStatus}
      runError={runController.runError}
      ontabchange={(next) => runController.setBottomTab(next)}
    />
  </div>

  <ConfirmDialog
    bind:open={resetConfirmOpen}
    variant="danger"
    title={m.editor_resetConfirmTitle()}
    message={m.editor_resetConfirm()}
    confirmText={m.editor_reset()}
    onconfirm={confirmReset}
    oncancel={() => (resetConfirmOpen = false)}
  />
</div>
