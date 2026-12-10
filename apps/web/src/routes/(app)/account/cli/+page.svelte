<script lang="ts">
  import { KeyRound, LogOut } from "@lucide/svelte";

  import { m } from "#lib/paraglide/messages.js";
  import { formatDateTime } from "#lib/utils/datetime.js";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import Section from "#lib/components/primitives/ui/Section.svelte";
  import { Badge } from "#lib/components/primitives/ui/badge/index.js";
  import { Card } from "#lib/components/primitives/ui/card/index.js";
  import CopyButton from "#lib/components/primitives/ui/CopyButton.svelte";
  import ConfirmDialog from "#lib/components/primitives/ui/ConfirmDialog.svelte";

  import type { ActionData, PageData } from "./$types";

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let confirmOpen = $state(false);
  let pending = $state<{ id: string; name: string } | null>(null);

  function openConfirm(token: { id: string; name: string }) {
    pending = { id: token.id, name: token.name };
    confirmOpen = true;
  }

  function cancelConfirm() {
    confirmOpen = false;
    pending = null;
  }

  function runConfirmed() {
    const target = pending;
    confirmOpen = false;
    pending = null;
    if (!target) return;
    const el = document.getElementById(`revoke-${target.id}`);
    if (el instanceof HTMLFormElement) el.requestSubmit();
  }

  function formatDate(value: string | null): string {
    return value ? formatDateTime(value) : m.cliSignIns_never();
  }

  function isActive(token: { status: string; expiresAt: string }): boolean {
    return token.status === "active" && new Date(token.expiresAt).getTime() > Date.now();
  }

  function statusLabel(token: { status: string; expiresAt: string }): string {
    if (token.status !== "active") return m.cliSignIns_status_revoked();
    return isActive(token) ? m.cliSignIns_status_active() : m.cliSignIns_status_expired();
  }

  function resolveActionError(key: string): string {
    switch (key) {
      case "forbidden":
        return m.cliSignIns_errorForbidden();
      case "notFound":
        return m.cliSignIns_errorNotFound();
      case "invalid":
        return m.cliSignIns_errorInvalid();
      default:
        return m.cliSignIns_errorUnexpected();
    }
  }

  const plaintextToken = $derived(
    form && "token" in form && typeof form.token === "string" ? form.token : null,
  );

  const actionError = $derived(
    form && "errorKey" in form && typeof form.errorKey === "string"
      ? resolveActionError(form.errorKey)
      : null,
  );
</script>

<PageContainer width="full">
  <Section>
    {#snippet header()}
      <div class="flex flex-col gap-2">
        <a href="/settings" class="text-body-sm text-muted-foreground hover:text-foreground">
          {m.navigation_settings()}
        </a>
        <h1 class="text-title-lg">{m.cliSignIns_title()}</h1>
        <p>{m.cliSignIns_subtitle()}</p>
      </div>
    {/snippet}

    <div class="grid gap-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
      <div class="flex flex-col gap-4">
        {#if plaintextToken}
          <Card variant="strong" size="md" class="border-success/40">
            <div class="flex items-center gap-2">
              <KeyRound aria-hidden="true" class="h-4 w-4 text-success" />
              <h2 class="text-title-sm">{m.cliSignIns_copyNowTitle()}</h2>
            </div>
            <p class="text-body-sm text-muted-foreground">{m.cliSignIns_copyNowHint()}</p>
            <div class="flex items-start gap-2">
              <code
                class="min-w-0 flex-1 break-all rounded-md border border-border bg-background p-3 text-body-sm"
              >
                {plaintextToken}
              </code>
              <CopyButton text={plaintextToken ?? ""} class="mt-1 shrink-0" />
            </div>
          </Card>
        {/if}

        {#if actionError}
          <Card variant="surface" size="sm" class="border-destructive/50">
            <p class="text-body-sm text-destructive">{actionError}</p>
          </Card>
        {/if}

        <Card variant="surface" size="md">
          <div class="flex flex-col gap-1">
            <h2 class="text-title-sm">{m.cliSignIns_createTitle()}</h2>
            <p class="text-body-sm text-muted-foreground">{m.cliSignIns_createHint()}</p>
          </div>

          <form method="POST" action="?/create" class="flex flex-col gap-4">
            <label class="flex flex-col gap-1.5">
              <span class="text-body-sm font-medium">{m.cliSignIns_nameLabel()}</span>
              <input
                name="name"
                required
                maxlength="80"
                placeholder={m.cliSignIns_namePlaceholder()}
                class="rounded-md border border-border bg-background px-3 py-2 text-body-sm focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              />
            </label>

            <label class="flex flex-col gap-1.5">
              <span class="text-body-sm font-medium">{m.cliSignIns_expiryLabel()}</span>
              <select
                name="expiresInDays"
                class="rounded-md border border-border bg-background px-3 py-2 text-body-sm focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              >
                {#each data.expiryPresets as days}
                  <option value={days} selected={days === 30}>
                    {days === 365
                      ? m.cliSignIns_expiryOneYear()
                      : m.cliSignIns_expiryDays({ days })}
                  </option>
                {/each}
              </select>
            </label>

            <button
              type="submit"
              class="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-body-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <KeyRound aria-hidden="true" class="h-4 w-4" />
              {m.cliSignIns_createButton()}
            </button>
          </form>
        </Card>
      </div>

      <div class="flex flex-col gap-4">
        {#if data.tokens.length === 0}
          <Card variant="surface" size="md">
            <h2 class="text-title-sm">{m.cliSignIns_emptyTitle()}</h2>
            <p class="text-body-sm text-muted-foreground">{m.cliSignIns_emptyHint()}</p>
          </Card>
        {:else}
          {#each data.tokens as token (token.id)}
            <Card variant="surface" size="md">
              <div class="flex flex-col gap-3">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-title-sm">{token.name}</h2>
                    <Badge variant={isActive(token) ? "success" : "muted"} size="sm">
                      {statusLabel(token)}
                    </Badge>
                  </div>
                  <div class="text-right text-caption text-muted-foreground">
                    <p>{m.cliSignIns_created({ date: formatDate(token.createdAt) })}</p>
                    <p>{m.cliSignIns_expires({ date: formatDate(token.expiresAt) })}</p>
                  </div>
                </div>

                <dl class="grid gap-2 text-body-sm sm:grid-cols-3">
                  <div>
                    <dt class="text-caption text-muted-foreground">
                      {m.cliSignIns_lastUsed()}
                    </dt>
                    <dd>{formatDate(token.lastUsedAt)}</dd>
                  </div>
                  <div>
                    <dt class="text-caption text-muted-foreground">{m.cliSignIns_lastIp()}</dt>
                    <dd>{token.lastUsedIp ?? "—"}</dd>
                  </div>
                  <div>
                    <dt class="text-caption text-muted-foreground">
                      {m.cliSignIns_lastClient()}
                    </dt>
                    <dd>{token.lastUsedClient ?? "—"}</dd>
                  </div>
                </dl>

                {#if isActive(token)}
                  <form id="revoke-{token.id}" method="POST" action="?/revoke">
                    <input type="hidden" name="id" value={token.id} />
                    <button
                      type="button"
                      onclick={() => openConfirm(token)}
                      class="inline-flex h-8 items-center justify-center gap-2 rounded-md border border-destructive/50 px-3 text-body-sm font-medium text-destructive transition-colors hover:bg-destructive/10"
                    >
                      <LogOut aria-hidden="true" class="h-4 w-4" />
                      {m.cliSignIns_revoke()}
                    </button>
                  </form>
                {/if}
              </div>
            </Card>
          {/each}
        {/if}
      </div>
    </div>

    <ConfirmDialog
      bind:open={confirmOpen}
      title={m.cliSignIns_revokeConfirmTitle()}
      message={m.cliSignIns_revokeConfirmMessage({ name: pending?.name ?? "" })}
      confirmText={m.cliSignIns_revoke()}
      variant="danger"
      onconfirm={runConfirmed}
      oncancel={cancelConfirm}
    />
  </Section>
</PageContainer>
