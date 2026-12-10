<script lang="ts">
  import { enhance } from "$app/forms";
  import { goto, refreshAll } from "$app/navigation";
  import { authClient } from "#lib/auth.client.js";
  import * as Dialog from "#lib/components/primitives/ui/dialog/index.js";
  import { m } from "#lib/paraglide/messages.js";
  import { toasts } from "#lib/stores/toast.js";

  interface Props {
    open: boolean;
    passkeys: { canRemove: boolean; id: string; name: string }[];
    returnTo: string | null;
  }

  let { open = $bindable(false), passkeys, returnTo }: Props = $props();
  let busy = $state(false);
  let error = $state("");

  async function addPasskey() {
    error = "";
    busy = true;
    try {
      const result = await authClient.passkey.addPasskey({
        name: `Passkey ${passkeys.length + 1}`,
      });
      if (result?.error) {
        error = result.error.message ?? m.account_passkey_addError();
        return;
      }
      toasts.success(m.account_passkey_addSuccess());
      if (returnTo) await goto(returnTo, { refreshAll: true });
      else await refreshAll();
    } catch {
      error = m.account_passkey_addError();
    } finally {
      busy = false;
    }
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content showCloseButton class="max-w-lg">
    <Dialog.Header>
      <Dialog.Title>Passkey</Dialog.Title>
      <Dialog.Description>{m.account_passkey_description()}</Dialog.Description>
    </Dialog.Header>

    <div class="flex flex-col gap-3">
      {#if error}
        <p class="text-body-sm text-destructive" role="alert">{error}</p>
      {/if}
      {#each passkeys as passkey (passkey.id)}
        <div
          class="flex items-center justify-between gap-4 rounded-md border border-border px-4 py-3"
        >
          <span class="text-body-sm font-medium">{passkey.name}</span>
          {#if passkey.canRemove}
            <form
              method="POST"
              action="?/deletePasskey"
              use:enhance={() => {
                error = "";
                busy = true;
                return async ({ result }) => {
                  busy = false;
                  if (result.type === "failure") {
                    error = (result.data?.error as string) ?? m.account_passkey_verifyFailed();
                    return;
                  }
                  toasts.success(m.account_passkey_removeSuccess());
                  await refreshAll();
                };
              }}
            >
              <input type="hidden" name="id" value={passkey.id} />
              <button
                type="submit"
                disabled={busy}
                class="rounded-md border border-destructive/40 px-3 py-1.5 text-caption font-medium text-destructive disabled:cursor-not-allowed disabled:opacity-50"
              >
                {m.account_passkey_remove()}
              </button>
            </form>
          {/if}
        </div>
      {/each}
      <button
        type="button"
        onclick={addPasskey}
        disabled={busy}
        class="self-start rounded-md border border-border px-3 py-1.5 text-caption font-medium disabled:cursor-not-allowed disabled:opacity-50"
      >
        {m.account_passkey_add()}
      </button>
    </div>
  </Dialog.Content>
</Dialog.Root>
