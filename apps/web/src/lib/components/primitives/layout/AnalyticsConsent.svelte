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
    class="glass fixed inset-x-0 bottom-0 z-[var(--z-overlay)] flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-border-subtle px-4 py-1.5 text-caption text-muted-foreground"
  >
    <p>
      {m.analyticsConsent_body()}
      <a class="underline underline-offset-4 hover:text-foreground" href="/legal/privacy">
        {m.analyticsConsent_learnMore()}
      </a>
    </p>
    <div class="flex gap-1">
      <Button
        class="h-7 px-2.5 text-caption"
        variant="ghost"
        size="sm"
        onclick={() => choose("denied")}
      >
        {m.analyticsConsent_decline()}
      </Button>
      <Button
        class="h-7 px-2.5 text-caption"
        variant="outline"
        size="sm"
        onclick={() => choose("granted")}
      >
        {m.analyticsConsent_accept()}
      </Button>
    </div>
  </section>
{/if}
