<script lang="ts">
  import { CircleHelp } from "@lucide/svelte";
  import { Tooltip } from "./tooltip/index.js";

  interface Props {
    text: string;
    nowrap?: boolean | undefined;
  }

  let { text, nowrap = false }: Props = $props();
</script>

<Tooltip
  content={text}
  contentClass={nowrap ? "max-w-none whitespace-pre" : "whitespace-pre-line"}
  onclick={(e: MouseEvent) => e.preventDefault()}
>
  {#snippet child({ props })}
    <button
      {...props}
      type="button"
      class="inline-flex cursor-help items-center align-middle text-muted-foreground transition-colors hover:text-foreground"
      aria-label={text}
    >
      <CircleHelp class="size-3.5" aria-hidden="true" />
    </button>
  {/snippet}
</Tooltip>
