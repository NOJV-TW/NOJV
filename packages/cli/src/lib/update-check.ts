import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { version } from "../../package.json";
import { cacheDir } from "./config";

const DAY_MS = 24 * 60 * 60 * 1000;

function newer(latest: string, current: string): boolean {
  const a = latest.split(/[.-]/).map(Number);
  const b = current.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

export async function latestPublishedVersion(): Promise<string | null> {
  const response = await fetch("https://registry.npmjs.org/nojv/latest", {
    signal: AbortSignal.timeout(1500),
  });
  if (!response.ok) return null;
  return ((await response.json()) as { version?: string }).version ?? null;
}

export async function notifyIfOutdated(): Promise<void> {
  if (process.env.CI || process.env.NOJV_NO_UPDATE_CHECK || !process.stderr.isTTY) return;
  const stamp = path.join(cacheDir(), "update-check.json");
  try {
    const last = JSON.parse(await readFile(stamp, "utf8")) as { checkedAt: number };
    if (Date.now() - last.checkedAt < DAY_MS) return;
  } catch {
    // first run
  }
  try {
    await mkdir(cacheDir(), { recursive: true });
    await writeFile(stamp, JSON.stringify({ checkedAt: Date.now() }));
    const latest = await latestPublishedVersion();
    if (latest && newer(latest, version)) {
      process.stderr.write(
        `nojv ${latest} is available (you have ${version}). Run \`nojv update\`.\n`,
      );
    }
  } catch {
    // ponytail: an offline update check stays silent
  }
}

export { newer as isNewerVersion };
