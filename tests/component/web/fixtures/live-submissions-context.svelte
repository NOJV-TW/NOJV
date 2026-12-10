<script lang="ts">
  import { untrack } from "svelte";
  import LiveSubmissionsFeed from "#lib/components/features/coursework/LiveSubmissionsFeed.svelte";
  import type { ComponentProps } from "svelte";
  type FeedProps = ComponentProps<typeof LiveSubmissionsFeed>;
  let {
    initialRows,
    initialScope,
  }: { initialRows: FeedProps["rows"]; initialScope: FeedProps["scope"] } = $props();
  let rows = $state(untrack(() => initialRows));
  let scope = $state(untrack(() => initialScope));
  export function changeContext(nextScope: FeedProps["scope"], next: FeedProps["rows"]) {
    scope = nextScope;
    rows = next;
  }
</script>

<LiveSubmissionsFeed {rows} {scope} />
