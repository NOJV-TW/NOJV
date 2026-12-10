<script lang="ts">
  import { page } from "$app/state";

  import { m } from "#lib/paraglide/messages.js";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import { Card } from "#lib/components/primitives/ui/card/index.js";
  import { Button } from "#lib/components/primitives/ui/button/index.js";
  import StepUpForm from "#lib/components/features/account/StepUpForm.svelte";

  import type { ActionData, PageData } from "./$types";

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const decided = $derived(form && "decided" in form ? form.decided : null);
  const errorText = $derived.by(() => {
    const key = form && "errorKey" in form ? form.errorKey : data.invalid ? "invalid" : null;
    if (key === "invalid") return m.device_errorInvalid();
    if (key === "forbidden") return m.device_errorForbidden();
    if (key) return m.device_errorUnexpected();
    return null;
  });
  const returnTo = $derived(page.url.pathname + page.url.search);
  const setupHref = $derived(
    `/settings?setupSecurity=1&returnTo=${encodeURIComponent(returnTo)}`,
  );
</script>

<PageContainer width="form">
  <div class="flex min-h-[50vh] items-center justify-center">
    <Card variant="elevated" size="md" class="w-full max-w-md">
      {#if decided === "approved"}
        <h1 class="text-title-lg">{m.device_approvedTitle()}</h1>
        <p class="text-body-sm text-muted-foreground">{m.device_approvedHint()}</p>
      {:else if decided === "denied"}
        <h1 class="text-title-lg">{m.device_deniedTitle()}</h1>
        <p class="text-body-sm text-muted-foreground">{m.device_deniedHint()}</p>
      {:else}
        {#if errorText}
          <p class="text-body-sm text-destructive" role="alert">{errorText}</p>
        {/if}
        {#if data.request}
          <h1 class="text-title-lg">{m.device_confirmTitle()}</h1>
          <p class="text-body-sm">
            {m.device_confirmHint({ client: data.request.clientName })}
          </p>
          <p class="text-body-sm text-muted-foreground">
            {m.device_checkCode({ code: data.request.userCode })}
          </p>
          {#if data.stepUp.setupRequired}
            <p class="text-body-sm text-muted-foreground">{m.device_setupRequired()}</p>
            <Button href={setupHref}>{m.device_setupAction()}</Button>
          {:else if data.stepUp.required}
            <StepUpForm
              purpose="cli"
              hasTotp={data.stepUp.hasTotp}
              hasPasskey={data.stepUp.hasPasskey}
              {returnTo}
            />
          {:else}
            <form method="POST" class="flex gap-2">
              <input type="hidden" name="userCode" value={data.request.userCode} />
              <Button type="submit" name="decision" value="approve">
                {m.device_approve()}
              </Button>
              <Button type="submit" name="decision" value="deny" variant="outline">
                {m.device_deny()}
              </Button>
            </form>
          {/if}
        {:else}
          <h1 class="text-title-lg">{m.device_title()}</h1>
          <p class="text-body-sm text-muted-foreground">{m.device_subtitle()}</p>
          <form method="GET" class="flex flex-col gap-3">
            <label class="flex flex-col gap-1.5">
              <span class="text-body-sm font-medium">{m.device_codeLabel()}</span>
              <input
                name="code"
                required
                autocomplete="off"
                placeholder="ABCD-EFGH"
                class="rounded-md border border-border bg-background px-3 py-2 font-mono text-body uppercase tracking-widest focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              />
            </label>
            <Button type="submit">{m.device_continue()}</Button>
          </form>
        {/if}
      {/if}
    </Card>
  </div>
</PageContainer>
