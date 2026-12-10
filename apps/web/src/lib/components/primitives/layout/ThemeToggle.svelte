<script lang="ts">
  import { Tooltip } from "#lib/components/primitives/ui/tooltip/index.js";
  import SunIcon from "@lucide/svelte/icons/sun";
  import MoonIcon from "@lucide/svelte/icons/moon";
  import { IconButton } from "#lib/components/primitives/ui/button/index.js";
  import { m } from "#lib/paraglide/messages.js";
  import {
    persistThemeMode,
    readThemeMode,
    resolveIsDark,
    toggleThemeMode,
    type ThemeMode,
  } from "#lib/stores/theme.js";

  let mode = $state<ThemeMode>("system");
  let isDark = $state(false);

  function applyResolved(next: ThemeMode, animate: boolean) {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    isDark = resolveIsDark(next, prefersDark);
    if (animate) document.documentElement.classList.add("theme-transition");
    document.documentElement.classList.toggle("dark", isDark);
    if (animate) {
      setTimeout(() => document.documentElement.classList.remove("theme-transition"), 200);
    }
  }

  function cycle() {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    mode = toggleThemeMode(mode, prefersDark);
    persistThemeMode(mode);
    applyResolved(mode, true);
  }

  $effect(() => {
    mode = readThemeMode();
    applyResolved(mode, false);

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (mode === "system") applyResolved("system", true);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== "nojv-theme" && event.key !== null) return;
      mode = readThemeMode();
      applyResolved(mode, true);
    };
    mq.addEventListener("change", onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      mq.removeEventListener("change", onChange);
      window.removeEventListener("storage", onStorage);
    };
  });

  let label = $derived(
    mode === "system"
      ? m.theme_modeSystem()
      : mode === "dark"
        ? m.theme_modeDark()
        : m.theme_modeLight(),
  );
</script>

<Tooltip content={label} onclick={cycle}>
  {#snippet child({ props })}
    <IconButton {...props} variant="ghost" size="sm" {label}>
      {#if isDark}
        <MoonIcon aria-hidden="true" class="size-4" />
      {:else}
        <SunIcon aria-hidden="true" class="size-4" />
      {/if}
    </IconButton>
  {/snippet}
</Tooltip>
