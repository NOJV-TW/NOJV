<script lang="ts">
  import * as Dialog from "#lib/components/primitives/ui/dialog/index.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import { m } from "#lib/paraglide/messages.js";
  import { api, ApiError, apiErrorMessage } from "#lib/services/api.js";
  import { toasts } from "#lib/stores/toast.js";

  interface Props {
    open: boolean;
    target: { kind: "post" | "comment"; id: string | null };
  }

  let { open = $bindable(false), target }: Props = $props();

  const uid = $props.id();

  let reason = $state("");
  let submitting = $state(false);
  let alreadyReported = $state(false);

  $effect(() => {
    if (open) {
      reason = "";
      alreadyReported = false;
    }
  });

  async function submit() {
    const { kind, id } = target;
    if (submitting || !id || reason.trim().length === 0) return;
    submitting = true;
    try {
      const report = { id, reason: reason.trim() };
      await (kind === "post" ? api.posts.report(report) : api.posts.reportComment(report));
      toasts.success(m.posts_reportSuccess());
      open = false;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) alreadyReported = true;
      else toasts.error(apiErrorMessage(error, m.posts_reportError()));
    } finally {
      submitting = false;
    }
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content showCloseButton>
    <Dialog.Header>
      <Dialog.Title>{m.posts_reportTitle()}</Dialog.Title>
    </Dialog.Header>
    <label class="sr-only" for="{uid}-report-reason">{m.posts_reportReasonPlaceholder()}</label>
    <textarea
      id="{uid}-report-reason"
      class="w-full rounded-md border border-border bg-background px-3 py-2 text-body-sm leading-6"
      rows="4"
      maxlength="1000"
      placeholder={m.posts_reportReasonPlaceholder()}
      bind:value={reason}></textarea>
    {#if alreadyReported}
      <p class="text-caption text-destructive" role="alert">{m.posts_reportAlready()}</p>
    {/if}
    <Dialog.Footer>
      <Button variant="outline" onclick={() => (open = false)}>
        {m.common_cancel()}
      </Button>
      <Button
        variant="destructive"
        disabled={submitting || reason.trim().length === 0}
        onclick={submit}
      >
        {submitting ? m.posts_reportSubmitting() : m.posts_reportSubmit()}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
