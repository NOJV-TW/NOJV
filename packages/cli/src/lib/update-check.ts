import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { isClientVersionSupported } from "@nojv/core/api";

import { version } from "../../package.json";
import { cacheDir } from "./config";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function latestPublishedVersion(): Promise<string | null> {
  const response = await fetch("https://registry.npmjs.org/@nojv%2Fcli/latest", {
    signal: AbortSignal.timeout(1500),
  });
  if (!response.ok) return null;
  return ((await response.json()) as { version?: string }).version ?? null;
}

export async function notifyIfOutdated(): Promise<void> {
  if (process.env.CI || process.env.NOJV_NO_UPDATE_CHECK || !process.stderr.isTTY) return;
  const stamp = path.join(cacheDir(), "update-check.json");
  const last = await readFile(stamp, "utf8")
    .then((text) => (JSON.parse(text) as { checkedAt: number }).checkedAt)
    .catch(() => 0);
  if (Date.now() - last < DAY_MS) return;
  await mkdir(cacheDir(), { recursive: true })
    .then(() => writeFile(stamp, JSON.stringify({ checkedAt: Date.now() })))
    .catch(() => undefined);
  const latest = await latestPublishedVersion().catch(() => null);
  if (latest && !isClientVersionSupported(version, latest)) {
    process.stderr.write(
      `nojv ${latest} is available (you have ${version}). Run \`nojv update\`.\n`,
    );
  }
}
