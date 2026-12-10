<script lang="ts">
  import type { problemDomain } from "@nojv/application";
  import { untrack } from "svelte";
  import PublicProblemsTab from "#lib/components/features/problem/listings/PublicProblemsTab.svelte";
  let { initial }: { initial: problemDomain.ProblemListResult } = $props();
  let result = $state(untrack(() => initial));
  export function refresh(next: problemDomain.ProblemListResult) {
    result = next;
  }
</script>

<PublicProblemsTab publicResult={result} loggedIn={false} />
