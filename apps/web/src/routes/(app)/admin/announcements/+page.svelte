<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { enhance } from "$app/forms";
  import { RadioGroup } from "bits-ui";
  import AnnouncementViewDialog from "#lib/components/features/announcement/AnnouncementViewDialog.svelte";
  import ImageDropZone from "#lib/components/primitives/ui/ImageDropZone.svelte";
  import { Badge } from "#lib/components/primitives/ui/badge/index.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import { Card } from "#lib/components/primitives/ui/card/index.js";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import PageHeader from "#lib/components/primitives/layout/PageHeader.svelte";
  import EmptyState from "#lib/components/primitives/ui/EmptyState.svelte";
  import FormField from "#lib/components/primitives/ui/FormField.svelte";
  import { Input } from "#lib/components/primitives/ui/input/index.js";
  import { m } from "#lib/paraglide/messages.js";
  import { formatDate } from "#lib/utils/datetime.js";
  import { isoDateTimeToLocal, serializeDateTimeFormData } from "#lib/utils/datetime-form.js";
  import { markdownToPlainText } from "@nojv/core";
  import { Megaphone, Pencil, Pin, Plus, Send, Trash2 } from "@lucide/svelte";

  let { data } = $props();

  type AnnouncementRow = (typeof data.announcements)[number];

  let editingId = $state<string | null>(null);
  let editingContent = $state("");
  let createContent = $state("");
  let showCreateForm = $state(false);
  let viewing = $state<AnnouncementRow | null>(null);
  let viewOpen = $state(false);

  function openView(announcement: AnnouncementRow) {
    viewing = announcement;
    viewOpen = true;
  }

  function startEditing(announcement: AnnouncementRow) {
    editingId = announcement.id;
    editingContent = announcement.content;
  }

  function closeCreateForm() {
    showCreateForm = false;
    createContent = "";
  }

  type Audience = "all" | "students" | "teachers";

  const AUDIENCE_OPTIONS: { value: Audience; label: () => string }[] = [
    { value: "all", label: () => m.admin_announcement_audience_all() },
    { value: "students", label: () => m.admin_announcement_audience_students() },
    { value: "teachers", label: () => m.admin_announcement_audience_teachers() },
  ];

  function audienceBadgeVariant(audience: Audience): "muted" | "info" | "secondary" {
    if (audience === "students") return "info";
    if (audience === "teachers") return "secondary";
    return "muted";
  }

  function audienceLabel(audience: Audience) {
    if (audience === "students") return m.admin_announcement_audience_students();
    if (audience === "teachers") return m.admin_announcement_audience_teachers();
    return m.admin_announcement_audience_all();
  }
</script>

{#snippet announcementsActions()}
  <Button
    variant="default"
    size="default"
    type="button"
    onclick={() => (showCreateForm ? closeCreateForm() : (showCreateForm = true))}
  >
    <Plus aria-hidden="true" class="h-4 w-4" />
    {m.admin_announcementsNew()}
  </Button>
{/snippet}

<PageContainer class="space-y-6">
  <PageHeader title={m.admin_announcementsTitle()} actions={announcementsActions} />

  {#if showCreateForm}
    <Card variant="flat" size="md">
      <h3 class="text-title-sm font-semibold">{m.admin_announcementsNew()}</h3>
      <form
        class="space-y-4"
        method="POST"
        action="?/create"
        use:enhance={(event) => {
          if (event.formData) serializeDateTimeFormData(event.formData, ["expiresAt"]);
          return async ({ result, update }) => {
            await update({ navigate: false });
            if (result.type === "success") closeCreateForm();
          };
        }}
      >
        <FormField label={m.admin_announcementsFieldTitle()} for="create-title" required>
          <Input
            id="create-title"
            name="title"
            placeholder={m.admin_announcementsFieldTitle()}
            required
          />
        </FormField>
        <FormField
          label={m.admin_announcementsFieldContent()}
          hint={m.admin_announcementsMarkdownHint()}
          for="create-content"
          required
        >
          <ImageDropZone
            id="create-content"
            name="content"
            required
            rows="6"
            class="flex min-h-32 w-full min-w-0 rounded-sm border border-input bg-background px-3 py-2 text-body shadow-rest outline-none transition-[border-color,box-shadow] duration-fast ease-out-soft placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            placeholder={m.admin_announcementsFieldContent()}
            bind:value={createContent}
          />
        </FormField>
        <FormField label={m.admin_announcement_audience_label()} for="create-audience-all">
          <RadioGroup.Root
            name="audience"
            value="all"
            class="flex flex-wrap gap-3"
            orientation="horizontal"
          >
            {#each AUDIENCE_OPTIONS as opt (opt.value)}
              <label class="flex items-center gap-2 text-body-sm">
                <RadioGroup.Item
                  id="create-audience-{opt.value}"
                  value={opt.value}
                  class="grid size-4 place-items-center rounded-full border border-input data-[state=checked]:border-primary"
                >
                  {#snippet children({ checked })}
                    {#if checked}
                      <span class="size-2 rounded-full bg-primary"></span>
                    {/if}
                  {/snippet}
                </RadioGroup.Item>
                {opt.label()}
              </label>
            {/each}
          </RadioGroup.Root>
        </FormField>
        <FormField
          label={m.admin_announcement_expiresAt_label()}
          hint={m.admin_announcement_expiresAt_helper()}
          for="create-expiresAt"
        >
          <Input id="create-expiresAt" type="datetime-local" name="expiresAt" />
        </FormField>
        <div class="flex flex-wrap items-center gap-4">
          <label class="flex items-center gap-2 text-body-sm">
            <input type="checkbox" name="pinned" class="size-4" />
            {m.admin_announcementsPinned()}
          </label>
          <label class="flex items-center gap-2 text-body-sm">
            <input type="checkbox" name="published" class="size-4" />
            {m.admin_announcementsPublished()}
          </label>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="default">
            {m.admin_announcementsCreate()}
          </Button>
          <Button type="button" variant="ghost" onclick={closeCreateForm}>
            {m.common_cancel()}
          </Button>
        </div>
      </form>
    </Card>
  {/if}

  <Card variant="surface" size="lg">
    {#if data.announcements.length === 0}
      <EmptyState
        variant="onboarding"
        icon={Megaphone}
        title={m.admin_announcementsEmpty()}
        description={m.admin_announcementsEmptyHint()}
      />
    {:else}
      <div class="space-y-3">
        {#each data.announcements as ann (ann.id)}
          <article
            class="rounded-md border bg-[color:var(--color-panel-strong)] backdrop-blur-sm {ann.published
              ? 'border-border'
              : 'border-dashed border-border-strong'}"
            class:px-5={editingId === ann.id}
            class:py-4={editingId === ann.id}
          >
            {#if editingId === ann.id}
              <form
                class="space-y-4"
                method="POST"
                action="?/update"
                use:enhance={(event) => {
                  if (event.formData) serializeDateTimeFormData(event.formData, ["expiresAt"]);
                  return async ({ update }) => {
                    editingId = null;
                    await update({ navigate: false });
                  };
                }}
              >
                <input type="hidden" name="id" value={ann.id} />
                <FormField
                  label={m.admin_announcementsFieldTitle()}
                  for="edit-title-{ann.id}"
                  required
                >
                  <Input id="edit-title-{ann.id}" name="title" value={ann.title} required />
                </FormField>
                <FormField
                  label={m.admin_announcementsFieldContent()}
                  hint={m.admin_announcementsMarkdownHint()}
                  for="edit-content-{ann.id}"
                  required
                >
                  <ImageDropZone
                    id="edit-content-{ann.id}"
                    name="content"
                    required
                    rows="6"
                    class="flex min-h-32 w-full min-w-0 rounded-sm border border-input bg-background px-3 py-2 text-body shadow-rest outline-none transition-[border-color,box-shadow] duration-fast ease-out-soft placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    bind:value={editingContent}
                  />
                </FormField>
                <FormField
                  label={m.admin_announcement_audience_label()}
                  for="edit-audience-{ann.id}-all"
                >
                  <RadioGroup.Root
                    name="audience"
                    value={ann.audience}
                    class="flex flex-wrap gap-3"
                    orientation="horizontal"
                  >
                    {#each AUDIENCE_OPTIONS as opt (opt.value)}
                      <label class="flex items-center gap-2 text-body-sm">
                        <RadioGroup.Item
                          id="edit-audience-{ann.id}-{opt.value}"
                          value={opt.value}
                          class="grid size-4 place-items-center rounded-full border border-input data-[state=checked]:border-primary"
                        >
                          {#snippet children({ checked })}
                            {#if checked}
                              <span class="size-2 rounded-full bg-primary"></span>
                            {/if}
                          {/snippet}
                        </RadioGroup.Item>
                        {opt.label()}
                      </label>
                    {/each}
                  </RadioGroup.Root>
                </FormField>
                <FormField
                  label={m.admin_announcement_expiresAt_label()}
                  hint={m.admin_announcement_expiresAt_helper()}
                  for="edit-expiresAt-{ann.id}"
                >
                  <Input
                    id="edit-expiresAt-{ann.id}"
                    type="datetime-local"
                    name="expiresAt"
                    value={isoDateTimeToLocal(ann.expiresAt)}
                  />
                </FormField>
                <div class="flex flex-wrap items-center gap-4">
                  <label class="flex items-center gap-2 text-body-sm">
                    <input type="checkbox" name="pinned" checked={ann.pinned} class="size-4" />
                    {m.admin_announcementsPinned()}
                  </label>
                  <label class="flex items-center gap-2 text-body-sm">
                    <input
                      type="checkbox"
                      name="published"
                      checked={ann.published}
                      class="size-4"
                    />
                    {m.admin_announcementsPublished()}
                  </label>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <Button type="submit" variant="default">{m.common_save()}</Button>
                  <Button type="button" variant="ghost" onclick={() => (editingId = null)}>
                    {m.common_cancel()}
                  </Button>
                </div>
              </form>
            {:else}
              <div
                class="cursor-pointer rounded-md px-4 py-3 transition-colors duration-fast ease-out-soft hover:bg-accent/40"
                onclick={() => openView(ann)}
                onkeydown={(e) => {
                  if (e.currentTarget !== e.target) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openView(ann);
                  }
                }}
                role="button"
                tabindex="0"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0 flex-1">
                    <h3
                      class="flex flex-wrap items-center gap-1.5 text-body-sm font-semibold text-foreground"
                    >
                      {#if ann.pinned}
                        <Pin
                          aria-hidden="true"
                          class="size-3.5 shrink-0 text-primary"
                          aria-label={m.admin_announcementsPinned()}
                        />
                      {/if}
                      <span class="truncate">{ann.title}</span>
                      {#if !ann.published}
                        <span class="sr-only">{m.admin_announcementsDraft()}</span>
                      {/if}
                      <Badge variant={audienceBadgeVariant(ann.audience)} size="xs">
                        {audienceLabel(ann.audience)}
                      </Badge>
                    </h3>
                    {#if ann.content}
                      <p class="mt-1 line-clamp-2 text-body-sm text-muted-foreground">
                        {markdownToPlainText(ann.content)}
                      </p>
                    {/if}
                  </div>
                  <div class="flex shrink-0 flex-col items-end gap-2">
                    <time
                      class="text-caption text-muted-foreground tabular-nums"
                      datetime={ann.createdAt}
                    >
                      {formatDate(ann.createdAt)}
                    </time>
                    <div
                      class="flex items-center gap-1"
                      onclick={(e) => e.stopPropagation()}
                      role="presentation"
                    >
                      <form method="POST" action="?/togglePin" use:enhance>
                        <input type="hidden" name="id" value={ann.id} />
                        <Tooltip
                          content={ann.pinned
                            ? m.admin_announcementsUnpin()
                            : m.admin_announcementsPin()}
                        >
                          {#snippet child({ props })}
                            <button
                              {...props}
                              type="submit"
                              class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent transition-colors duration-fast ease-out-soft {ann.pinned
                                ? 'bg-transparent text-primary hover:bg-transparent hover:text-primary'
                                : 'bg-transparent text-muted-foreground hover:bg-transparent hover:text-foreground'}"
                              aria-label={ann.pinned
                                ? m.admin_announcementsUnpin()
                                : m.admin_announcementsPin()}
                              aria-pressed={ann.pinned}
                            >
                              <Pin aria-hidden="true" class="h-3.5 w-3.5" />
                            </button>
                          {/snippet}
                        </Tooltip>
                      </form>
                      <form method="POST" action="?/togglePublish" use:enhance>
                        <input type="hidden" name="id" value={ann.id} />
                        <Tooltip
                          content={ann.published
                            ? m.admin_announcementsUnpublish()
                            : m.admin_announcementsPublish()}
                        >
                          {#snippet child({ props })}
                            <button
                              {...props}
                              type="submit"
                              class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent transition-colors duration-fast ease-out-soft {ann.published
                                ? 'bg-transparent text-success hover:bg-transparent hover:text-success'
                                : 'bg-transparent text-muted-foreground hover:bg-transparent hover:text-foreground'}"
                              aria-label={ann.published
                                ? m.admin_announcementsUnpublish()
                                : m.admin_announcementsPublish()}
                              aria-pressed={ann.published}
                            >
                              <Send aria-hidden="true" class="h-3.5 w-3.5" />
                            </button>
                          {/snippet}
                        </Tooltip>
                      </form>
                      <Tooltip content={m.common_edit()} onclick={() => startEditing(ann)}>
                        {#snippet child({ props })}
                          <button
                            {...props}
                            type="button"
                            class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-transparent hover:text-foreground"
                            aria-label={m.common_edit()}
                          >
                            <Pencil aria-hidden="true" class="h-3.5 w-3.5" />
                          </button>
                        {/snippet}
                      </Tooltip>
                      <form
                        method="POST"
                        action="?/delete"
                        use:enhance={({ cancel }) => {
                          if (!confirm(m.admin_announcementsDeleteConfirm())) {
                            cancel();
                          }
                        }}
                      >
                        <input type="hidden" name="id" value={ann.id} />
                        <Tooltip content={m.common_delete()}>
                          {#snippet child({ props })}
                            <button
                              {...props}
                              type="submit"
                              class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-transparent hover:text-destructive"
                              aria-label={m.common_delete()}
                            >
                              <Trash2 aria-hidden="true" class="h-3.5 w-3.5" />
                            </button>
                          {/snippet}
                        </Tooltip>
                      </form>
                    </div>
                  </div>
                </div>
              </div>
            {/if}
          </article>
        {/each}
      </div>
    {/if}
  </Card>
</PageContainer>

<AnnouncementViewDialog bind:open={viewOpen} announcement={viewing} />
