<script lang="ts">
  import { m } from "#lib/paraglide/messages.js";
  import type { ProblemDetail } from "#lib/types/index.js";
  import { onDestroy } from "svelte";
  import MonacoScriptEditor from "#lib/components/primitives/ui/MonacoScriptEditor.svelte";
  import { createDocumentMouseDrag } from "./editor-bindings";

  type WorkspaceFile = ProblemDetail["workspaceFiles"][number];

  interface Props {
    files: WorkspaceFile[];
    fontSize: number;
    selectedIndex: number;
    selectedContent: string;
    onselect: (index: number) => void;
    onfilechange: (value: string) => void;
  }

  let { files, fontSize, selectedIndex, selectedContent, onselect, onfilechange }: Props =
    $props();

  let filesWidth = $state(220);
  let layoutContainer: HTMLDivElement | null = $state(null);
  let isResizing = $state(false);

  let containerWidth = $state(0);
  let maxFilesWidth = $derived(Math.max(120, containerWidth * 0.7));

  function clampFilesWidth(next: number): number {
    return Math.max(120, Math.min(maxFilesWidth, next));
  }

  const filesDrag = createDocumentMouseDrag({
    cursor: "col-resize",
    onStart: () => (isResizing = true),
    onEnd: () => (isResizing = false),
    onMove: (ev) => {
      const container = layoutContainer;
      if (!container) return;
      filesWidth = clampFilesWidth(ev.clientX - container.getBoundingClientRect().left);
    },
  });

  onDestroy(filesDrag.dispose);

  let selectedFile = $derived<WorkspaceFile | undefined>(files[selectedIndex]);
</script>

<div
  bind:this={layoutContainer}
  bind:clientWidth={containerWidth}
  class="absolute inset-0 flex"
>
  <aside
    class="shrink-0 overflow-y-auto bg-[color:var(--color-panel)] p-2"
    style="width: {filesWidth}px"
  >
    <p
      class="mb-2 px-2 pt-1 text-caption font-semibold uppercase tracking-wide text-muted-foreground"
    >
      {m.workspace_filesHeading()}
    </p>
    <ul class="space-y-0.5">
      {#each files as file, index (`${file.language}::${file.path}`)}
        <li>
          <button
            type="button"
            class="flex w-full items-center justify-between px-2 py-1.5 text-left text-body-sm transition-[background-color,color] duration-fast ease-out-soft hover:bg-accent {selectedIndex ===
            index
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground'}"
            onclick={() => onselect(index)}
          >
            <span class="truncate font-mono text-caption">{file.path}</span>
            <span
              class="ml-2 px-1.5 py-0.5 text-micro font-medium uppercase tracking-wide {file.visibility ===
              'editable'
                ? 'bg-success/15 text-success'
                : 'bg-muted text-muted-foreground'}"
            >
              {file.visibility === "editable"
                ? m.workspace_visibilityEditable()
                : m.workspace_visibilityReadonly()}
            </span>
          </button>
        </li>
      {/each}
    </ul>
  </aside>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="group flex w-2 shrink-0 cursor-col-resize items-stretch justify-center outline-none"
    role="separator"
    aria-orientation="vertical"
    aria-label={m.common_resizeFilesPanel()}
    aria-valuemin={120}
    aria-valuemax={Math.round(maxFilesWidth)}
    aria-valuenow={Math.round(filesWidth)}
    tabindex="0"
    onmousedown={filesDrag.start}
    onkeydown={(e) => {
      if (e.key === "ArrowLeft") filesWidth = clampFilesWidth(filesWidth - 16);
      if (e.key === "ArrowRight") filesWidth = clampFilesWidth(filesWidth + 16);
    }}
  >
    <span
      aria-hidden="true"
      class="w-px transition-colors duration-fast {isResizing
        ? 'bg-primary'
        : 'bg-transparent group-hover:bg-primary/60 group-focus-visible:bg-primary/60'}"
    ></span>
  </div>
  <div class="flex min-w-0 flex-1 flex-col">
    {#if selectedFile}
      {@const file = selectedFile}
      {#if file.description !== ""}
        <p class="border-b border-border-subtle px-3 py-2 text-caption text-muted-foreground">
          {file.description}
        </p>
      {/if}
      <div class="min-h-0 flex-1">
        {#key `${file.language}::${file.path}`}
          <MonacoScriptEditor
            value={selectedContent}
            {fontSize}
            onchange={onfilechange}
            language={file.language}
            isReadOnly={file.visibility === "readonly"}
            height="100%"
          />
        {/key}
      </div>
    {/if}
  </div>
</div>
