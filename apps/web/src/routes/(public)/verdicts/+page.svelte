<script lang="ts">
  import { m } from "#lib/paraglide/messages.js";
  import PageContainer from "#lib/components/primitives/layout/PageContainer.svelte";
  import { Card } from "#lib/components/primitives/ui/card/index.js";
  import { verdictTone } from "#lib/utils/verdict-style.js";

  const verdicts = [
    ["AC", () => m.verdicts_ac()],
    ["WA", () => m.verdicts_wa()],
    ["TLE", () => m.verdicts_tle()],
    ["MLE", () => m.verdicts_mle()],
    ["RE", () => m.verdicts_re()],
    ["CE", () => m.verdicts_ce()],
    ["SE", () => m.verdicts_se()],
  ] as const;
</script>

<svelte:head>
  <title>{m.verdicts_title()} · NOJV</title>
  <meta name="description" content={m.verdicts_description()} />
</svelte:head>

<PageContainer width="form" class="space-y-6">
  <header class="space-y-2">
    <h1 class="text-title-lg font-bold leading-tight">{m.verdicts_title()}</h1>
    <p class="text-body-sm text-muted-foreground">{m.verdicts_description()}</p>
  </header>

  <section class="space-y-2">
    <h2 class="text-title-sm font-semibold">{m.verdicts_process()}</h2>
    <p class="text-body leading-relaxed">{m.verdicts_steps()}</p>
  </section>

  <Card variant="surface" size="lg" class="overflow-hidden p-0">
    <table class="w-full text-body-sm">
      <thead class="eyebrow border-b border-border-subtle bg-muted/30 text-left">
        <tr>
          <th scope="col" class="w-16 px-4 py-3 font-medium">{m.verdicts_code()}</th>
          <th scope="col" class="px-4 py-3 font-medium">{m.verdicts_meaning()}</th>
        </tr>
      </thead>
      <tbody>
        {#each verdicts as [code, description] (code)}
          <tr class="border-b border-border-subtle last:border-0">
            <th
              scope="row"
              class="px-4 py-3 align-top text-left font-mono text-body font-semibold {verdictTone(
                code,
              )}"
            >
              {code}
            </th>
            <td class="px-4 py-3 leading-relaxed">{description()}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </Card>

  <section class="space-y-2">
    <h2 class="text-title-sm font-semibold">{m.verdicts_exampleTitle()}</h2>
    <p class="text-body leading-relaxed">{m.verdicts_example()}</p>
  </section>
  <a href="/environment" class="inline-block text-primary underline underline-offset-2">
    {m.verdicts_environment()}
  </a>
</PageContainer>
