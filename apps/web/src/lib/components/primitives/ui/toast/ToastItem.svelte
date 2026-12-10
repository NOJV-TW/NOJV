<script lang="ts">
  import { prefersReducedMotion } from "svelte/motion";
  import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "@lucide/svelte";
  import { fade, fly } from "svelte/transition";
  import { duration, easeOutSoft } from "#lib/utils/motion.js";
  import { cn } from "#lib/utils/css.js";
  import { m } from "#lib/paraglide/messages.js";
  import { toasts, type Toast, type ToastType } from "#lib/stores/toast.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";

  interface Props {
    toast: Toast;
  }
  let { toast }: Props = $props();

  const icons = {
    success: CheckCircle2,
    error: AlertCircle,
    warning: AlertTriangle,
    info: Info,
  } as const;

  const iconTint: Record<ToastType, string> = {
    success: "bg-success/15 text-success",
    error: "bg-destructive/15 text-destructive",
    warning: "bg-warning/15 text-warning",
    info: "bg-info/15 text-info",
  };

  const Icon = $derived(icons[toast.type]);
  const isError = $derived(toast.type === "error");

  let hovered = false;
  let focused = false;

  function syncTimer() {
    if (hovered || focused) toasts.pause(toast.id);
    else toasts.resume(toast.id);
  }

  function setHovered(value: boolean) {
    hovered = value;
    syncTimer();
  }

  function handleFocusOut(event: FocusEvent) {
    const next = event.relatedTarget;
    focused = next instanceof Node && (event.currentTarget as HTMLElement).contains(next);
    syncTimer();
  }

  async function handleUndo() {
    if (!toast.undo) return;
    try {
      await toast.undo.onUndo();
    } finally {
      toasts.remove(toast.id);
    }
  }
</script>

{#if prefersReducedMotion.current}
  <div
    class={cn(
      "pointer-events-auto flex min-w-[280px] max-w-[420px] items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 shadow-hover backdrop-blur-sm",
    )}
    role={isError ? "alert" : "status"}
    aria-live={isError ? "assertive" : "polite"}
    onmouseenter={() => setHovered(true)}
    onmouseleave={() => setHovered(false)}
    onfocusin={() => {
      focused = true;
      syncTimer();
    }}
    onfocusout={handleFocusOut}
    in:fade|global={{ duration: duration.fast }}
    out:fade|global={{ duration: duration.instant }}
  >
    {@render body()}
  </div>
{:else}
  <div
    class={cn(
      "pointer-events-auto flex min-w-[280px] max-w-[420px] items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 shadow-hover backdrop-blur-sm",
    )}
    role={isError ? "alert" : "status"}
    aria-live={isError ? "assertive" : "polite"}
    onmouseenter={() => setHovered(true)}
    onmouseleave={() => setHovered(false)}
    onfocusin={() => {
      focused = true;
      syncTimer();
    }}
    onfocusout={handleFocusOut}
    in:fly|global={{ x: 24, duration: duration.normal, easing: easeOutSoft }}
    out:fly|global={{ x: 24, duration: duration.fast, easing: easeOutSoft }}
  >
    {@render body()}
  </div>
{/if}

{#snippet body()}
  <span
    class={cn(
      "flex size-8 shrink-0 items-center justify-center rounded-sm",
      iconTint[toast.type],
    )}
    aria-hidden="true"
  >
    <Icon class="size-4" />
  </span>

  <span class="flex-1 text-body-sm tabular-nums">{toast.message}</span>

  {#if toast.undo}
    <Button
      variant="ghost"
      size="sm"
      class="rounded-full px-3 text-body-sm font-medium"
      onclick={handleUndo}
    >
      {toast.undo.label}
    </Button>
  {/if}

  {#if toast.dismissible}
    <button
      type="button"
      class="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
      onclick={() => toasts.remove(toast.id)}
      aria-label={m.common_dismissNotification()}
    >
      <X class="size-4" aria-hidden="true" />
    </button>
  {/if}
{/snippet}
