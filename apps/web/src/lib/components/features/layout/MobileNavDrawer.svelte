<script lang="ts">
  import { fade, fly } from "svelte/transition";
  import { duration, easeOutSoft, motion } from "#lib/utils/motion.js";
  import { X } from "@lucide/svelte";
  import { Dialog } from "bits-ui";
  import type { Component } from "svelte";
  import { m } from "#lib/paraglide/messages.js";

  export interface MobileNavLink {
    href: string;
    label: string;
    icon: Component;
    active: boolean;
  }

  interface Props {
    open: boolean;
    items: MobileNavLink[];
    adminItems: MobileNavLink[];
    onclose: () => void;
  }

  let { open, items, adminItems, onclose }: Props = $props();
</script>

<Dialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next) onclose();
  }}
>
  <Dialog.Portal>
    <Dialog.Overlay forceMount>
      {#snippet child({ props, open: visible })}
        {#if visible}
          <div
            {...props}
            class="fixed inset-0 z-[var(--z-modal)] bg-background/50 backdrop-blur-[1px] lg:hidden"
            transition:fade={{ duration: duration.fast }}
          ></div>
        {/if}
      {/snippet}
    </Dialog.Overlay>
    <Dialog.Content forceMount aria-label={m.nav_menuHeading()}>
      {#snippet child({ props, open: visible })}
        {#if visible}
          <div
            {...props}
            class="fixed inset-y-0 left-0 z-[var(--z-modal)] flex w-72 max-w-[80vw] flex-col overflow-hidden border-r border-border bg-[color:var(--color-panel-strong)] shadow-modal backdrop-blur-md lg:hidden"
            transition:fly={{ x: -288, duration: motion(duration.normal), easing: easeOutSoft }}
          >
            <header
              class="flex h-16 shrink-0 items-center justify-between border-b border-border-subtle px-4"
            >
              <span class="text-title-sm font-bold tracking-tight">NOJV</span>
              <Dialog.Close
                class="grid size-11 place-items-center rounded-md text-muted-foreground transition-colors duration-fast ease-out-soft hover:bg-accent hover:text-foreground"
                aria-label={m.common_close()}
              >
                <X class="size-5" aria-hidden="true" />
              </Dialog.Close>
            </header>

            {#snippet navRow(item: MobileNavLink)}
              {@const Icon = item.icon}
              <a
                class="mb-1 flex min-h-[44px] items-center gap-3 rounded-md px-3 py-2.5 text-body-sm font-medium transition-colors duration-fast ease-out-soft {item.active
                  ? 'bg-accent/60 text-foreground'
                  : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'}"
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                onclick={onclose}
              >
                <Icon class="h-5 w-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{item.label}</span>
              </a>
            {/snippet}

            <nav class="flex-1 overflow-y-auto px-3 py-3">
              {#each items as item (item.href)}
                {@render navRow(item)}
              {/each}

              {#each adminItems as item (item.href)}
                {@render navRow(item)}
              {/each}
            </nav>
          </div>
        {/if}
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
