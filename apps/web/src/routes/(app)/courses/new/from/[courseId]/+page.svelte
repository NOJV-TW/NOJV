<script lang="ts">
  import { untrack } from "svelte";
  import { toasts } from "#lib/stores/toast.js";
  import { enhance } from "$app/forms";
  import { ArrowLeft, CalendarDays, Copy } from "@lucide/svelte";
  import { courseRolloverDays, shiftCourseDate } from "@nojv/core";
  import { m } from "#lib/paraglide/messages.js";
  import { inputClassName } from "#lib/utils/css.js";
  import { formatDateTime } from "#lib/utils/datetime.js";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let source = $state(untrack(() => data.sourceStart));
  let target = $state("");
  let adjustments = $state<Record<string, number | undefined>>({});
  let saving = $state(false);
  const days = $derived(courseRolloverDays(source, target));
  const schedules = $derived(data.preview.activities);
  const errors = $derived(form && "error" in form ? form.error : null);
  const labels = $derived([m.rollover_opens(), m.rollover_due(), m.rollover_ends()]);
</script>

<PageContainer class="mx-auto max-w-5xl">
  <a
    href="/courses/new"
    class="inline-flex items-center gap-2 text-body-sm text-muted-foreground hover:text-foreground"
  >
    <ArrowLeft class="size-4" />{m.coursesNew_title()}
  </a>
  <h1 class="mt-3 text-display font-medium tracking-tight">{m.rollover_start()}</h1>
  <p class="mb-7 text-muted-foreground">{m.rollover_source({ name: data.preview.title })}</p>
  <form
    method="POST"
    class="space-y-6"
    use:enhance={({ formData }) => {
      saving = true;
      const successMessage = m.rollover_created({
        term: String(formData.get("academicYear")) + "-" + String(formData.get("semester")),
        activities: schedules.length,
      });
      return async ({ update, result }) => {
        try {
          await update({ reset: false });
          if (result.type === "redirect") toasts.success(successMessage);
        } finally {
          saving = false;
        }
      };
    }}
  >
    <input type="hidden" name="scheduleRevision" value={data.preview.scheduleRevision} />
    <section class="glass rounded-xl p-6 shadow-rest">
      <h2 class="mb-4 text-title font-semibold">{m.rollover_newTerm()}</h2>
      <div class="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <label class="space-y-1 text-body-sm">
          {m.courseSettings_copyTitleLabel()}<input
            class={inputClassName}
            name="newTitle"
            required
            minlength="3"
            maxlength="120"
            value={data.preview.title}
          />
        </label>
        <label class="space-y-1 text-body-sm">
          {m.coursesNew_academicYearLabel()}<input
            class={inputClassName}
            name="academicYear"
            required
            type="number"
            min="100"
            max="999"
            value={data.preview.academicYear ?? undefined}
          />
        </label>
        <label class="space-y-1 text-body-sm">
          {m.coursesNew_semesterLabel()}<select class={inputClassName} name="semester" required>
            <option value="">{m.coursesNew_semesterPlaceholder()}</option>
            <option value="1">{m.coursesNew_semesterOption1()}</option><option value="2">
              {m.coursesNew_semesterOption2()}
            </option><option value="3">{m.coursesNew_semesterOption3()}</option>
          </select>
        </label>
      </div>
    </section>
    {#if schedules.length}
      <section class="glass rounded-xl p-6 shadow-rest">
        <h2 class="flex items-center gap-2 text-title font-semibold">
          <CalendarDays class="size-5 text-primary" />{m.rollover_schedule()}
        </h2>
        <p class="mt-1 text-body-sm text-muted-foreground">{m.rollover_scheduleHint()}</p>
        <div class="my-5 grid max-w-2xl gap-4 sm:grid-cols-2">
          <label class="space-y-1 text-body-sm">
            {m.rollover_oldStart()}<input
              class={inputClassName}
              type="date"
              name="sourceStart"
              required
              bind:value={source}
            />
          </label>
          <label class="space-y-1 text-body-sm">
            {m.rollover_newStart()}<input
              class={inputClassName}
              type="date"
              name="targetStart"
              required
              bind:value={target}
            />
          </label>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left text-body-sm">
            <thead class="border-b border-border text-muted-foreground">
              <tr>
                <th scope="col" class="py-2">{m.rollover_activity()}</th><th scope="col">
                  {m.rollover_before()}
                </th><th scope="col">{m.rollover_after()}</th><th scope="col">
                  {m.rollover_adjust()}
                </th>
              </tr>
            </thead>
            <tbody>
              {#each schedules as a (a.key)}
                <tr class="border-b border-border-subtle align-top">
                  <th scope="row" class="min-w-32 py-3 pr-3 font-medium">
                    <span class="block text-caption text-muted-foreground">
                      {a.kind === "exam"
                        ? m.courseOverview_examsHeading()
                        : m.courseOverview_assignmentsHeading()}
                    </span>{a.title}
                  </th>
                  {#each [false, true] as shifted (shifted)}
                    <td class="min-w-44 py-3 pr-3 tabular-nums">
                      {#each [a.start, a.due, a.end] as at, i (i)}
                        {#if at}
                          <div>
                            <span class="mr-2 text-caption text-muted-foreground">
                              {labels[i]}
                            </span>{!shifted
                              ? formatDateTime(at)
                              : Number.isFinite(days)
                                ? formatDateTime(
                                    shiftCourseDate(
                                      new Date(at),
                                      days + (adjustments[a.key] ?? 0),
                                    ),
                                  )
                                : "—"}
                          </div>
                        {/if}
                      {/each}
                    </td>
                  {/each}
                  <td class="py-3">
                    <input
                      aria-label={m.rollover_adjustActivity({ name: a.title })}
                      class={inputClassName + " w-20"}
                      type="number"
                      min="-366"
                      max="366"
                      placeholder="0"
                      name={"adjust:" + a.key}
                      bind:value={adjustments[a.key]}
                    />
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </section>
    {:else}
      <input type="hidden" name="sourceStart" value={source} /><input
        type="hidden"
        name="targetStart"
        value={source}
      />
    {/if}
    <div class="border-t border-border pt-4">
      <p class="mb-3 text-body-sm text-muted-foreground">
        {m.rollover_result({
          activities: schedules.length,
          problems: schedules.reduce((sum, a) => sum + a.problems, 0),
        })}
      </p>
      {#if errors}<p role="alert" class="mb-3 text-body-sm text-destructive">{errors}</p>{/if}
      <Button type="submit" loading={saving} disabled={saving}>
        <Copy class="size-4" />{m.rollover_create()}
      </Button>
    </div>
  </form>
</PageContainer>
