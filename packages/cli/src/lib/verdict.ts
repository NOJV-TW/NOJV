import { setTimeout as sleep } from "node:timers/promises";

import type { NojvClient } from "./client";

const PENDING = new Set(["pending_upload", "queued", "compiling", "running"]);

export const DEFAULT_WAIT_SEC = 300;

export async function waitForVerdict(
  client: NojvClient,
  submissionId: string,
  { timeoutSec = DEFAULT_WAIT_SEC }: { timeoutSec?: number | undefined } = {},
) {
  const deadline = Date.now() + timeoutSec * 1000;
  let last = await client.submissions.get({ id: submissionId });
  let delay = 1000;
  while (PENDING.has(last.status) && Date.now() < deadline) {
    await sleep(delay);
    delay = Math.min(delay + 500, 3000);
    last = await client.submissions.get({ id: submissionId });
  }
  return last;
}

export function describeVerdict(result: {
  status: string;
  result: { score: number; runtimeMs: number; memoryKb?: number | undefined } | null;
}): string {
  if (PENDING.has(result.status)) return `${result.status} (still judging)`;
  const r = result.result;
  if (!r) return result.status;
  const memory = r.memoryKb === undefined ? "" : `, ${String(r.memoryKb)} KB`;
  return `${result.status}: score ${String(r.score)}, ${String(r.runtimeMs)} ms${memory}`;
}
