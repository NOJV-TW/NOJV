<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import X from "@lucide/svelte/icons/x";
  import { MAX_TESTCASE_FILE_BYTES } from "@nojv/core";
  import JSZip from "jszip";
  import { refreshAll } from "$app/navigation";
  import { m } from "#lib/paraglide/messages.js";
  import ImageDropZone from "#lib/components/primitives/ui/ImageDropZone.svelte";
  import HelpTooltip from "#lib/components/primitives/ui/HelpTooltip.svelte";
  import {
    DEFAULT_TESTCASE_NAME_PATTERN,
    detectSubtasksFromFiles,
    type ParsedCase,
    type SubtaskConfig,
  } from "../detect-subtasks";
  import { postProblemAction } from "#lib/utils/actions.js";

  interface Props {
    problemId: string;
    onError: (msg: string | null) => void;
  }

  let { problemId, onError }: Props = $props();

  const smallInputClassName =
    "w-full rounded-lg border border-border bg-[color:var(--color-panel)] px-2 py-1.5 text-caption font-mono";

  let regexPattern = $state(DEFAULT_TESTCASE_NAME_PATTERN);
  let inExt = $state(".in");
  let outExt = $state(".out");
  let zipFileName = $state<string | null>(null);
  let zipRawFiles = $state<{ name: string; content: string }[]>([]);
  let parsedCases = $state<ParsedCase[]>([]);
  let subtasks = $state<SubtaskConfig[]>([]);
  let uploadSaving = $state(false);

  let totalPoints = $derived(subtasks.reduce((sum, s) => sum + s.points, 0));

  const MAX_ZIP_SIZE = 50 * 1024 * 1024;

  function translateDetectError(code: string): string {
    switch (code) {
      case "invalid_regex":
        return m.testcases_errorInvalidRegex();
      case "no_files_matched":
        return m.testcases_errorNoFilesMatched({ regex: regexPattern, inExt, outExt });
      default:
        return code;
    }
  }

  function reparse() {
    if (zipRawFiles.length === 0) return;
    const result = detectSubtasksFromFiles(zipRawFiles, regexPattern, inExt, outExt);
    if (result.error) {
      onError(translateDetectError(result.error));
      parsedCases = [];
      subtasks = [];
      return;
    }
    parsedCases = result.cases;
    subtasks = result.subtasks;
    onError(null);
  }

  async function handleZipUpload(file: File) {
    if (file.size > MAX_ZIP_SIZE) {
      onError(m.testcases_zipTooLarge({ size: Math.round(file.size / 1024 / 1024) }));
      return;
    }
    try {
      const zip = await JSZip.loadAsync(file);
      const allFiles: { name: string; content: string }[] = [];
      const fileNames = Object.keys(zip.files).filter((n) => !zip.files[n]?.dir);

      for (const name of fileNames) {
        const zipEntry = zip.files[name];
        if (!zipEntry) continue;
        const bytes = await zipEntry.async("uint8array");
        if (bytes.byteLength > MAX_TESTCASE_FILE_BYTES) {
          onError(
            m.testcases_fileTooLarge({
              fileName: name,
              max: MAX_TESTCASE_FILE_BYTES / (1024 * 1024),
            }),
          );
          return;
        }
        const content = new TextDecoder().decode(bytes);
        allFiles.push({ name, content });
      }

      zipRawFiles = allFiles;
      zipFileName = file.name;
      reparse();
    } catch {
      onError(m.testcases_zipParseError());
    }
  }

  function updateSubtask(index: number, patch: Partial<SubtaskConfig>) {
    subtasks = subtasks.map((s, i) => (i === index ? { ...s, ...patch } : s));
  }

  function autoSplitEvenly(count: number) {
    if (parsedCases.length === 0 || count < 1) return;
    const perGroup = Math.ceil(parsedCases.length / count);
    const newSubtasks: SubtaskConfig[] = [];
    for (let i = 0; i < count; i++) {
      const start = i * perGroup;
      const end = Math.min(start + perGroup, parsedCases.length);
      if (start >= parsedCases.length) break;
      const indices = Array.from({ length: end - start }, (_, k) => start + k);
      newSubtasks.push({
        description: "",
        points: 100,
        caseIndices: indices,
      });
    }
    subtasks = newSubtasks;
  }

  async function uploadSubtasks() {
    uploadSaving = true;
    onError(null);
    const saved = new Set<SubtaskConfig>();
    try {
      // Sequential, not Promise.all: the server assigns each set's ordinal from
      // max(ordinal)+1, so parallel creates race to the same ordinal and collide
      // on the [problemId, ordinal] unique constraint — only one would survive.
      for (const [index, subtask] of subtasks.entries()) {
        if (subtask.caseIndices.length === 0) continue;
        try {
          await postProblemAction(problemId, "createTestcaseSet", {
            data: JSON.stringify({
              cases: subtask.caseIndices.map((idx) => ({
                input: parsedCases[idx]?.input ?? "",
                output: parsedCases[idx]?.output ?? "",
              })),
              description: subtask.description,
              weight: subtask.points,
            }),
          });
        } catch (e) {
          onError(
            m.testcases_subtaskUploadFailed({
              number: index + 1,
              error: e instanceof Error ? e.message : m.testcases_uploadFailed(),
            }),
          );
          subtasks = subtasks.filter((s) => !saved.has(s));
          return;
        }
        saved.add(subtask);
      }
      parsedCases = [];
      subtasks = [];
      zipRawFiles = [];
      zipFileName = null;
    } finally {
      uploadSaving = false;
      if (saved.size > 0) await refreshAll();
    }
  }
</script>

<section
  class="rounded-xl border border-border-subtle bg-[color:var(--color-panel)] px-6 py-6 shadow-rest backdrop-blur-sm"
>
  <p class="text-body-sm font-bold">
    {m.testcases_uploadZip()}
    <HelpTooltip text={m.testcases_zipFormatHelp()} />
  </p>
  <p class="mt-1 text-caption text-muted-foreground">
    {m.testcases_uploadZipHint()}
  </p>

  <div
    class="mt-3 rounded-lg border border-dashed border-border-subtle bg-[color:var(--color-panel)] px-4 py-3"
  >
    <div class="flex flex-wrap items-end gap-3">
      <div class="grid gap-1">
        <span class="text-caption text-muted-foreground">
          {m.testcases_regex()}
          <HelpTooltip text={m.testcases_zipStructureHint()} />
        </span>
        <input
          class="{smallInputClassName} w-48"
          oninput={(e) => {
            regexPattern = (e.target as HTMLInputElement).value;
            reparse();
          }}
          placeholder={DEFAULT_TESTCASE_NAME_PATTERN}
          value={regexPattern}
        />
      </div>
      <div class="grid gap-1">
        <span class="text-caption text-muted-foreground">{m.testcases_inputExtension()}</span>
        <input
          class="{smallInputClassName} w-16"
          oninput={(e) => {
            inExt = (e.target as HTMLInputElement).value;
            reparse();
          }}
          value={inExt}
        />
      </div>
      <div class="grid gap-1">
        <span class="text-caption text-muted-foreground">{m.testcases_outputExtension()}</span>
        <input
          class="{smallInputClassName} w-16"
          oninput={(e) => {
            outExt = (e.target as HTMLInputElement).value;
            reparse();
          }}
          value={outExt}
        />
      </div>
      <div class="grid gap-1">
        <span class="text-caption text-muted-foreground">
          {m.testcases_uploadZip()}
        </span>
        <input
          accept=".zip"
          class="text-caption file:mr-2 file:rounded-full file:border file:border-border file:bg-[color:var(--color-panel)] file:px-3 file:py-1.5 file:text-caption file:font-semibold hover:file:bg-accent"
          onchange={(e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (file) void handleZipUpload(file);
          }}
          type="file"
        />
      </div>
    </div>
  </div>

  {#if parsedCases.length > 0}
    <div class="mt-4 space-y-4">
      <div class="flex flex-wrap items-center gap-3">
        <span
          class="rounded-full bg-success/15 px-3 py-1.5 text-caption font-medium text-success"
        >
          {m.testcases_casesUploaded({
            fileName: zipFileName ?? "",
            count: parsedCases.length,
          })}
        </span>
        <span class="text-caption text-muted-foreground">
          {m.testcases_subtasksDetected({ count: subtasks.length })}
        </span>
        <span class="text-caption font-medium tabular-nums text-muted-foreground">
          {totalPoints} pts
        </span>
      </div>

      <div class="flex items-center gap-2">
        <span class="text-caption text-muted-foreground">{m.testcases_autoSplitInto()}</span>
        {#each [1, 2, 3, 4, 5] as n (n)}
          <button
            class="rounded-full border px-3 py-1 text-caption font-medium tabular-nums transition-[transform,box-shadow,background-color] duration-fast ease-out-soft {subtasks.length ===
            n
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border hover:bg-accent'}"
            onclick={() => autoSplitEvenly(n)}
            type="button"
          >
            {n}
          </button>
        {/each}
      </div>

      <div class="grid gap-4">
        <div class="flex items-center justify-end gap-2 text-body-sm">
          <span class="text-muted-foreground">
            {m.testcases_totalWeight()}:
            <HelpTooltip text={m.testcases_totalWeightHelp()} />
          </span>
          <span class="font-bold tabular-nums">
            {totalPoints}
          </span>
        </div>
        {#each subtasks as subtask, si (`subtask-${si}`)}
          <div
            class="rounded-lg border border-border-subtle bg-[color:var(--color-panel)] px-5 py-4 shadow-rest"
          >
            <div class="flex flex-wrap items-center gap-3">
              <span class="text-body-sm font-semibold tabular-nums">
                #subtask{si + 1}
              </span>
              <label class="grid gap-1">
                <span class="text-caption font-medium text-muted-foreground">
                  {m.testcases_subtaskWeight()}
                </span>
                <div class="flex items-center gap-1">
                  <input
                    class="w-20 rounded-lg border-2 border-primary/30 bg-[color:var(--color-panel)] px-2 py-2 text-body-sm font-bold text-primary tabular-nums"
                    min="0"
                    oninput={(e) =>
                      updateSubtask(si, {
                        points: Number((e.target as HTMLInputElement).value) || 0,
                      })}
                    type="number"
                    value={subtask.points}
                  />
                  <span class="text-caption text-muted-foreground">pts</span>
                </div>
              </label>
              <span
                class="mt-auto rounded-full bg-info/15 px-2.5 py-1 text-caption font-medium text-info tabular-nums"
              >
                {m.testcases_casesCount({ count: subtask.caseIndices.length })}
              </span>
              {#if subtasks.length > 1}
                <Tooltip
                  content={m.testcases_removeSubtask()}
                  onclick={() => (subtasks = subtasks.filter((_, i) => i !== si))}
                >
                  {#snippet child({ props })}
                    <button
                      {...props}
                      class="ml-auto mt-auto inline-flex size-7 items-center justify-center rounded bg-transparent text-destructive transition-[color] duration-fast ease-out-soft hover:bg-transparent hover:text-destructive"
                      type="button"
                      aria-label={m.testcases_removeSubtask()}
                    >
                      <X aria-hidden="true" class="size-4" />
                    </button>
                  {/snippet}
                </Tooltip>
              {/if}
            </div>
            <label class="mt-3 grid gap-1">
              <span class="text-caption font-medium text-muted-foreground">
                {m.testcases_editSetDescription()}
              </span>
              <ImageDropZone
                class="min-h-16 w-full rounded-lg border border-border bg-[color:var(--color-panel)] px-3 py-2 text-body-sm"
                name={`subtask-description-${String(si)}`}
                bind:value={subtask.description}
                {problemId}
              />
            </label>
          </div>
        {/each}
      </div>

      <button
        class="rounded-full bg-primary px-5 py-2.5 text-body-sm font-semibold text-white transition-[transform,box-shadow,background-color] duration-fast ease-out-soft hover:-translate-y-0.5 disabled:opacity-70"
        onclick={uploadSubtasks}
        disabled={uploadSaving || subtasks.length === 0}
        type="button"
      >
        {uploadSaving
          ? m.testcases_saving()
          : m.testcases_uploadSubtasks({ count: subtasks.length })}
      </button>
    </div>
  {/if}
</section>
