<script lang="ts">
  import { onDestroy } from "svelte";
  import { api, apiErrorMessage } from "#lib/services/api.js";
  import {
    readSignal,
    watchRejudge,
    requestSubmissionRefresh,
  } from "#lib/services/submission-tracker.js";
  import type { RejudgeProgress } from "@nojv/core";

  import * as Dialog from "#lib/components/primitives/ui/dialog/index.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import { m } from "#lib/paraglide/messages.js";
  import { toasts } from "#lib/stores/toast.js";

  type RejudgeScope =
    | { type: "practice" }
    | { type: "assignment"; id: string }
    | { type: "exam"; id: string }
    | { type: "contest"; id: string };

  interface Props {
    problemId: string;
    open: boolean;
    scope?: RejudgeScope;
    onOpenChange: (v: boolean) => void;
  }

  let { problemId, open, scope = { type: "practice" }, onOpenChange }: Props = $props();

  let submitting = $state(false);
  let error = $state<string | null>(null);

  let workflowId = $state<string | null>(null);
  let progress = $state<RejudgeProgress>({ status: "queued", completed: 0, total: 0 });
  let done = $derived(
    progress.status === "completed" ||
      progress.status === "failed" ||
      progress.status === "cancelled",
  );
  let cancelling = $state(false);
  let cancellationRequested = $state(false);
  let queryError = $state<string | null>(null);
  let stopWatching: (() => void) | undefined;
  let disposed = false;
  let contextEpoch = 0;

  function stopPolling() {
    stopWatching?.();
    stopWatching = undefined;
  }
  function startPolling() {
    stopPolling();
    if (!workflowId) return;
    stopWatching = watchRejudge(
      workflowId,
      [],
      (next) => {
        if (disposed) return;
        progress = next;
        queryError = null;
      },
      () => {
        if (!disposed) queryError = m.rejudge_progress_unavailable();
      },
    );
  }

  const contextKey = $derived(JSON.stringify([problemId, scope]));
  $effect(() => {
    const [currentProblem, currentScope] = JSON.parse(contextKey) as [string, RejudgeScope];
    contextEpoch++;
    reset();
    submitting = false;
    if (!open) return;
    const controller = new AbortController();
    void api.rejudges
      .list(
        { problemId: currentProblem, ...scopeFields(currentScope) },
        { signal: readSignal(controller.signal) },
      )
      .then(({ items }) => {
        if (controller.signal.aborted || disposed || workflowId) return;
        const latest = items[0];
        if (!latest) return;
        workflowId = latest.workflowId;
        progress = latest;
        startPolling();
      })
      .catch(() => {
        if (!controller.signal.aborted) queryError = m.rejudge_progress_unavailable();
      });
    return () => controller.abort();
  });

  async function handleCancel() {
    const id = workflowId;
    if (!id || cancelling || cancellationRequested) return;
    cancelling = true;
    try {
      await api.rejudges.cancel({ workflowId: id });
      if (workflowId !== id || disposed) return;
      cancellationRequested = true;
      toasts.success(m.rejudge_cancel_requested());
    } catch {
      toasts.error(m.rejudge_toast_error());
    } finally {
      cancelling = false;
    }
  }

  function reset() {
    error = null;
    stopPolling();
    workflowId = null;
    progress = { status: "queued", completed: 0, total: 0 };
    queryError = null;
    cancellationRequested = false;
    cancelling = false;
  }

  function handleOpenChange(v: boolean) {
    if (!v) reset();
    onOpenChange(v);
  }

  onDestroy(() => {
    disposed = true;
    stopPolling();
  });

  function scopeDescription(): string {
    if (scope.type === "practice") return m.rejudge_dialog_problemScope();
    if (scope.type === "assignment") return m.rejudge_dialog_assignmentScope();
    if (scope.type === "exam") return m.rejudge_dialog_examScope();
    return m.rejudge_dialog_contestScope();
  }

  function scopeFields(target: RejudgeScope) {
    return target.type === "practice" ? {} : { [`${target.type}Id`]: target.id };
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (submitting) return;

    error = null;

    submitting = true;
    const requestEpoch = contextEpoch;
    try {
      const { body } = await api.rejudges.start({ problemId, ...scopeFields(scope) });
      if (disposed || requestEpoch !== contextEpoch) {
        watchRejudge(body.workflowId, [], () => {})();
        requestSubmissionRefresh();
        return;
      }
      workflowId = body.workflowId;
      progress = { status: "queued", completed: 0, total: 0 };
      requestSubmissionRefresh();
      startPolling();
    } catch (err) {
      if (disposed || requestEpoch !== contextEpoch) return;
      error = apiErrorMessage(err, m.rejudge_toast_error());
      toasts.error(error);
    } finally {
      if (requestEpoch === contextEpoch) submitting = false;
    }
  }

  function progressLabel() {
    switch (progress.status) {
      case "queued":
        return m.rejudge_progress_queued();
      case "running":
        return m.rejudge_progress_running();
      case "completed":
        return m.rejudge_progress_done();
      case "failed":
        return m.rejudge_progress_failed();
      case "cancelled":
        return m.rejudge_progress_cancelled();
    }
  }

  let percent = $derived(
    progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0,
  );
</script>

<Dialog.Root {open} onOpenChange={handleOpenChange}>
  <Dialog.Content showCloseButton>
    <Dialog.Header>
      <Dialog.Title>{m.rejudge_dialog_title()}</Dialog.Title>
      <Dialog.Description>
        {scopeDescription()}
      </Dialog.Description>
    </Dialog.Header>

    {#if workflowId}
      <div class="space-y-4">
        {#if queryError}
          <p class="text-caption text-destructive" role="alert">{queryError}</p>
        {/if}
        {#if cancellationRequested && !done}
          <p class="text-caption text-muted-foreground" role="status">
            {m.rejudge_cancel_requested()}
          </p>
        {/if}
        <div class="flex items-center justify-between text-body-sm">
          <span class="font-medium">
            {progressLabel()}
          </span>
          <span class="tabular-nums text-muted-foreground">
            {m.rejudge_progress_status({
              completed: progress.completed,
              total: progress.total,
            })}
          </span>
        </div>
        <div
          class="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label={progressLabel()}
          aria-valuemin="0"
          aria-valuemax={progress.total || 1}
          aria-valuenow={progress.completed}
        >
          <div
            class="h-full rounded-full bg-success transition-[width] duration-300 ease-out"
            style="width: {percent}%"
          ></div>
        </div>

        <Dialog.Footer>
          {#if !done}
            <Button
              type="button"
              variant="destructive"
              onclick={handleCancel}
              loading={cancelling}
              disabled={cancelling || cancellationRequested}
            >
              {m.rejudge_progress_cancelBtn()}
            </Button>
          {/if}
          <Button type="button" variant="outline" onclick={() => handleOpenChange(false)}>
            {m.rejudge_progress_closeBtn()}
          </Button>
        </Dialog.Footer>
      </div>
    {:else}
      <form class="space-y-4" onsubmit={handleSubmit}>
        {#if error}
          <p class="text-caption text-destructive" role="alert">{error}</p>
        {/if}

        <Dialog.Footer>
          <Button
            type="button"
            variant="outline"
            onclick={() => handleOpenChange(false)}
            disabled={submitting}
          >
            {m.rejudge_dialog_cancelBtn()}
          </Button>
          <Button type="submit" loading={submitting} disabled={submitting}>
            {m.rejudge_dialog_submitBtn()}
          </Button>
        </Dialog.Footer>
      </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>
