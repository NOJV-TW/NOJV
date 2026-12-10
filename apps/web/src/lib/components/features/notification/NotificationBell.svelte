<script lang="ts">
  import BellIcon from "@lucide/svelte/icons/bell";
  import { Popover } from "bits-ui";
  import { fly } from "svelte/transition";
  import { duration, easeOutSoft, motion } from "#lib/utils/motion.js";
  import { m } from "#lib/paraglide/messages.js";
  import { notifications } from "#lib/stores/notifications.svelte.js";
  import { cn } from "#lib/utils/css.js";
  import NotificationDropdown from "./NotificationDropdown.svelte";

  let displayCount = $derived(
    notifications.unreadCount > 99 ? "99+" : String(notifications.unreadCount),
  );
</script>

<Popover.Root>
  <Popover.Trigger
    aria-label={m.notification_bell_ariaLabel()}
    class={cn(
      "relative flex size-9 cursor-pointer items-center justify-center rounded-full border border-border-subtle bg-[color:var(--color-panel-strong)] text-foreground transition-[box-shadow] duration-fast ease-out-soft hover:shadow-hover",
      notifications.isAnimating && "bell-shake",
    )}
  >
    <BellIcon aria-hidden="true" size={18} />
    {#if notifications.unreadCount > 0}
      <span
        class={cn(
          "absolute -right-1 -top-1 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground",
          notifications.isAnimating && "dot-pulse",
        )}
        aria-label={m.notification_bell_unreadCount({ count: notifications.unreadCount })}
      >
        {displayCount}
      </span>
    {/if}
  </Popover.Trigger>
  <Popover.Portal>
    <Popover.Content forceMount align="end" sideOffset={8}>
      {#snippet child({ wrapperProps, props, open })}
        {#if open}
          <div {...wrapperProps}>
            <div
              {...props}
              class="z-50 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-modal backdrop-blur-sm"
              transition:fly={{
                y: -6,
                duration: motion(duration.fast),
                easing: easeOutSoft,
              }}
            >
              <NotificationDropdown />
            </div>
          </div>
        {/if}
      {/snippet}
    </Popover.Content>
  </Popover.Portal>
</Popover.Root>

<style>
  @keyframes bell-shake {
    0%,
    100% {
      transform: rotate(0);
    }
    20%,
    60% {
      transform: rotate(-8deg);
    }
    40%,
    80% {
      transform: rotate(8deg);
    }
  }

  :global(.bell-shake) {
    animation: bell-shake 450ms ease-in-out;
  }

  @keyframes dot-pulse {
    0%,
    100% {
      transform: scale(1);
    }
    50% {
      transform: scale(1.15);
    }
  }

  :global(.dot-pulse) {
    animation: dot-pulse 400ms ease-in-out;
  }
</style>
