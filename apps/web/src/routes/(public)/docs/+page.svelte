<script lang="ts">
  import { m } from "#lib/paraglide/messages.js";

  const install = "npm install --global nojv";
  const signIn = "nojv auth login";
  const student = `nojv todo
nojv open hw-demo-active/A --language cpp
cd demo-sliding-window-a
nojv test
nojv submit
nojv status`;
  const teacher = `nojv courses list
nojv assignments list --course <courseId>
nojv --help`;
  const sdk = `import { createClient } from "nojv";

const nojv = createClient({ token: process.env.NOJV_TOKEN });
const { items } = await nojv.upcoming.list();`;

  const blocks = [
    { heading: m.cliGuide_studentHeading, body: m.cliGuide_studentBody, code: student },
    { heading: m.cliGuide_teacherHeading, body: m.cliGuide_teacherBody, code: teacher },
  ];
</script>

<svelte:head>
  <title>{m.cliGuide_title()} · NOJV</title>
  <meta name="description" content={m.cliGuide_metaDescription()} />
</svelte:head>

{#snippet codeBlock(code: string)}
  <pre
    class="overflow-x-auto rounded-md border border-border-subtle bg-muted/40 px-4 py-3 font-mono text-body-sm text-foreground"><code
      >{code}</code
    ></pre>
{/snippet}

<div class="mx-auto max-w-3xl space-y-10">
  <section class="space-y-3">
    <h1 class="text-title-lg font-bold text-foreground">{m.cliGuide_title()}</h1>
    <p class="text-body-lg text-muted-foreground">{m.cliGuide_intro()}</p>
  </section>

  <section class="space-y-3">
    <h2 class="text-title-sm font-semibold text-foreground">{m.cliGuide_installHeading()}</h2>
    {@render codeBlock(install)}
    <p class="text-body text-muted-foreground">{m.cliGuide_installBody()}</p>
  </section>

  <section class="space-y-3">
    <h2 class="text-title-sm font-semibold text-foreground">{m.cliGuide_signInHeading()}</h2>
    {@render codeBlock(signIn)}
    <p class="text-body text-muted-foreground">
      {m.cliGuide_signInBody()}
      <a href="/account/cli" class="text-primary underline underline-offset-2">
        {m.cliGuide_signInLink()}
      </a>
    </p>
    <p class="text-body text-muted-foreground">{m.cliGuide_signInToken()}</p>
  </section>

  {#each blocks as block (block.code)}
    <section class="space-y-3">
      <h2 class="text-title-sm font-semibold text-foreground">{block.heading()}</h2>
      <p class="text-body text-muted-foreground">{block.body()}</p>
      {@render codeBlock(block.code)}
    </section>
  {/each}

  <section class="space-y-3">
    <h2 class="text-title-sm font-semibold text-foreground">{m.cliGuide_limitsHeading()}</h2>
    <p class="text-body text-muted-foreground">{m.cliGuide_limitsBody()}</p>
  </section>

  <section class="space-y-3">
    <h2 class="text-title-sm font-semibold text-foreground">{m.cliGuide_agentsHeading()}</h2>
    <p class="text-body text-muted-foreground">{m.cliGuide_agentsBody()}</p>
  </section>

  <section class="space-y-3">
    <h2 class="text-title-sm font-semibold text-foreground">{m.cliGuide_sdkHeading()}</h2>
    <p class="text-body text-muted-foreground">{m.cliGuide_sdkBody()}</p>
    {@render codeBlock(sdk)}
    <p class="text-body text-muted-foreground">
      <a href="/docs/api" class="text-primary underline underline-offset-2">
        {m.cliGuide_referenceLink()}
      </a>
    </p>
  </section>
</div>
