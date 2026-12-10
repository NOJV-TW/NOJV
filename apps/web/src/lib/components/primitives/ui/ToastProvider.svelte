<script lang="ts">
  import { flip } from "svelte/animate";
  import { cubicOut } from "svelte/easing";
  import { prefersReducedMotion } from "svelte/motion";
  import { toasts } from "#lib/stores/toast.js";
  import ToastItem from "./toast/ToastItem.svelte";
</script>

<div
  class="pointer-events-none fixed bottom-4 left-4 right-4 z-[var(--z-toast)] flex flex-col items-end gap-2 sm:left-auto sm:right-4"
>
  {#each $toasts as toast (toast.id)}
    <div animate:flip={{ duration: prefersReducedMotion.current ? 0 : 240, easing: cubicOut }}>
      <ToastItem {toast} />
    </div>
  {/each}
</div>
