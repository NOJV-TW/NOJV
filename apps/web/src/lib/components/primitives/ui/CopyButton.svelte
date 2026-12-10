<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { onDestroy } from "svelte";
  import { Copy, Check } from "@lucide/svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { cn } from "#lib/utils/css.js";

  interface Props {
    text: string;
    label?: string;
    class?: string | undefined;
  }

  let { text, label, class: className }: Props = $props();

  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    copied = true;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = false), 2000);
  }

  onDestroy(() => clearTimeout(timer));
</script>

<Tooltip content={copied ? m.common_copied() : (label ?? m.common_copy())} onclick={handleCopy}>
  {#snippet child({ props })}
    <button
      {...props}
      type="button"
      class={cn(
        "inline-flex size-7 items-center justify-center rounded bg-transparent p-1 focus-visible:outline-2 focus-visible:outline-ring text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-transparent hover:text-foreground",
        className,
      )}
      aria-label={copied ? m.common_copied() : (label ?? m.common_copy())}
    >
      {#if copied}
        <Check aria-hidden="true" class="size-3.5 text-primary" />
      {:else}
        <Copy aria-hidden="true" class="size-3.5" />
      {/if}
    </button>
  {/snippet}
</Tooltip>
