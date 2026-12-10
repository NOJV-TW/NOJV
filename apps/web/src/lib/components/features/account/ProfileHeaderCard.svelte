<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import { untrack } from "svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { appSuperForm } from "#lib/utils/super-form.js";
  import type { SuperValidated } from "sveltekit-superforms";
  import { Check, EyeOff, Pencil, X } from "@lucide/svelte";
  import AvatarUploader from "#lib/components/features/account/AvatarUploader.svelte";
  import { Card } from "#lib/components/primitives/ui/card/index.js";
  import { Badge } from "#lib/components/primitives/ui/badge/index.js";
  import { toasts } from "#lib/stores/toast.js";
  import type { FormMessage } from "#lib/types/form-message.js";

  interface Owner {
    platformRole: string;
    isSchoolVerified: boolean;
    nameForm: SuperValidated<{ name: string }>;
  }

  interface Props {
    owner: Owner;
    name: string;
    username: string | null;
    image: string | null;
    profilePublic: boolean;
    joinedDate: string;
    solvedCount: number;
  }

  let { owner, name, username, image, profilePublic, joinedDate, solvedCount }: Props =
    $props();

  let editingName = $state(false);

  function mapCode(code: string): string {
    return code === "INVALID_NAME" ? m.account_nameRequired() : code;
  }

  function roleLabel(role: string): string {
    switch (role) {
      case "admin":
        return m.common_roleAdmin();
      case "teacher":
        return m.common_roleTeacher();
      case "student":
        return m.common_roleStudent();
      default:
        return role;
    }
  }

  const {
    form: nameForm,
    errors: nameErrors,
    enhance: nameEnhance,
    message: nameMessage,
    submitting: nameSubmitting,
  } = appSuperForm<{ name: string }>(
    untrack(() => owner.nameForm),
    {
      resetForm: false,
      taintedMessage: null,
      onUpdated({ form }) {
        if (form.message?.kind === "success") {
          toasts.success(m.account_nameUpdated());
          editingName = false;
        }
      },
    },
  );

  function cancelNameEdit() {
    $nameForm.name = name;
    editingName = false;
  }

  const nameErrorText = $derived(
    $nameMessage?.kind === "error" ? mapCode($nameMessage.text) : null,
  );

  const iconBtnClass =
    "grid h-6 w-6 shrink-0 place-items-center rounded bg-transparent text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-transparent hover:text-foreground";
  const inputClass =
    "min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-body-sm focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30";
</script>

<Card variant="surface" size="lg">
  <div class="flex flex-wrap items-center gap-5">
    <AvatarUploader {image} {name} />
    <div class="min-w-0 flex-1">
      {#if editingName}
        <form
          method="POST"
          action="?/updateName"
          use:nameEnhance
          class="flex max-w-sm flex-col gap-1.5"
        >
          <div class="flex items-center gap-1.5">
            <!-- svelte-ignore a11y_autofocus -->
            <input
              id="edit-name"
              name="name"
              type="text"
              autocomplete="name"
              bind:value={$nameForm.name}
              class={inputClass}
              autofocus
            />
            <Tooltip content={m.account_save()}>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="submit"
                  class="{iconBtnClass} disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={$nameSubmitting}
                  aria-label={m.account_save()}
                >
                  <Check aria-hidden="true" class="h-4 w-4" />
                </button>
              {/snippet}
            </Tooltip>
            <Tooltip content={m.account_cancel()} onclick={cancelNameEdit}>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  class={iconBtnClass}
                  aria-label={m.account_cancel()}
                >
                  <X aria-hidden="true" class="h-4 w-4" />
                </button>
              {/snippet}
            </Tooltip>
          </div>
          {#if $nameErrors.name}
            <p class="text-caption text-destructive">{m.account_nameRequired()}</p>
          {:else if nameErrorText}
            <p class="text-caption text-destructive">{nameErrorText}</p>
          {/if}
        </form>
      {:else}
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="text-headline font-semibold leading-tight">{name}</h1>
          <Tooltip content={m.account_edit()} onclick={() => (editingName = true)}>
            {#snippet child({ props })}
              <button
                {...props}
                type="button"
                class={iconBtnClass}
                aria-label={m.account_edit()}
              >
                <Pencil aria-hidden="true" class="h-3.5 w-3.5" />
              </button>
            {/snippet}
          </Tooltip>
          <Badge variant="muted" size="sm">{roleLabel(owner.platformRole)}</Badge>
          {#if !profilePublic}
            <span
              class="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-0.5 text-caption font-medium text-muted-foreground"
            >
              <EyeOff class="size-3.5" />
              {m.userProfile_privateBadge()}
            </span>
          {/if}
        </div>
      {/if}

      <div class="mt-0.5 flex flex-wrap items-center gap-2">
        <span class="font-mono text-body-sm text-muted-foreground">
          {username ? `@${username}` : "—"}
        </span>
        {#if owner.isSchoolVerified}
          <Badge variant="success" size="sm" dot>
            {m.account_verifiedBadge()}
          </Badge>
        {/if}
      </div>

      <p class="mt-1 text-caption text-muted-foreground">
        {m.userProfile_joined({ date: joinedDate })}
      </p>
    </div>
    <div class="flex flex-col items-end gap-0.5">
      <span class="text-headline font-semibold tabular-nums">{solvedCount}</span>
      <span class="text-caption text-muted-foreground">{m.userProfile_solvedCount()}</span>
    </div>
  </div>
  {#if !profilePublic}
    <p class="mt-4 border-t border-border-subtle pt-4 text-caption text-muted-foreground">
      {m.userProfile_privateHint()}
    </p>
  {/if}
</Card>
