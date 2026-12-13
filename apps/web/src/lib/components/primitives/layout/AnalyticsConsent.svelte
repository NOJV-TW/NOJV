<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "#lib/paraglide/messages.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import {
    initializeGoogleAnalytics,
    persistAnalyticsConsent,
    readAnalyticsConsent,
    type AnalyticsConsent,
  } from "#lib/analytics.js";

  let open = $state(false);

  onMount(() => {
    const consent = readAnalyticsConsent();
    if (consent === "granted") initializeGoogleAnalytics(document);
    open = consent === null;
  });

  function choose(consent: AnalyticsConsent) {
    persistAnalyticsConsent(consent);
    if (consent === "granted") initializeGoogleAnalytics(document);
    open = false;
  }
</script>

{#if open}
  <section
    aria-label={m.analyticsConsent_title()}
    class="fixed inset-x-0 bottom-0 z-[var(--z-overlay)] flex flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-border bg-popover px-4 py-3 text-body-sm text-popover-foreground"
  >
    <p class="text-pretty">
      {m.analyticsConsent_body()}
      <a
        class="whitespace-nowrap underline underline-offset-4 hover:text-primary"
        href="/legal/privacy"
      >
        {m.analyticsConsent_learnMore()}
      </a>
    </p>
    <div class="flex gap-2 max-sm:w-full">
      <Button
        class="max-sm:flex-1"
        variant="outline"
        size="sm"
        onclick={() => choose("denied")}
      >
        {m.analyticsConsent_decline()}
      </Button>
      <Button
        class="max-sm:flex-1"
        variant="outline"
        size="sm"
        onclick={() => choose("granted")}
      >
        {m.analyticsConsent_accept()}
      </Button>
    </div>
  </section>
{/if}
