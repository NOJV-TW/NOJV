<script lang="ts">
  import type { Snippet } from "svelte";
  import { cn } from "#lib/utils/css.js";
  import { m } from "#lib/paraglide/messages.js";
  import HelpTooltip from "./HelpTooltip.svelte";

  interface Props {
    label: string;
    hint?: string | undefined;
    help?: string | undefined;
    error?: string | undefined;
    required?: boolean | undefined;
    for?: string | undefined;
    layout?: "stacked" | "inline" | undefined;
    class?: string | undefined;
    children: Snippet;
  }

  let {
    label,
    hint,
    help,
    error,
    required = false,
    for: htmlFor,
    layout = "stacked",
    class: className,
    children,
  }: Props = $props();

  const inline = $derived(layout === "inline");
</script>

{#snippet labelRow()}
  <div class={cn("flex items-center gap-1.5", inline && "md:min-h-10")}>
    <svelte:element
      this={htmlFor ? "label" : "span"}
      for={htmlFor}
      class="text-body-sm font-medium"
    >
      {label}
      {#if required}
        <span class="ml-0.5 text-destructive" aria-hidden="true">*</span>
        <span class="sr-only">{m.common_required()}</span>
      {/if}
    </svelte:element>
    {#if help}
      <HelpTooltip text={help} />
    {/if}
  </div>
{/snippet}

{#snippet messages()}
  {#if error}
    <p
      id={htmlFor ? `${htmlFor}-error` : undefined}
      class="text-caption text-destructive"
      role="alert"
    >
      {error}
    </p>
  {:else if hint}
    <p id={htmlFor ? `${htmlFor}-hint` : undefined} class="text-caption text-muted-foreground">
      {hint}
    </p>
  {/if}
{/snippet}

{#if inline}
  <div
    class={cn(
      "grid grid-cols-1 items-start gap-1.5 md:grid-cols-[220px_1fr] md:gap-6",
      className,
    )}
  >
    {@render labelRow()}
    <div class="flex min-w-0 flex-col gap-1.5">
      {@render children()}
      {@render messages()}
    </div>
  </div>
{:else}
  <div class={cn("flex flex-col gap-1.5", className)}>
    {@render labelRow()}
    {@render children()}
    {@render messages()}
  </div>
{/if}
