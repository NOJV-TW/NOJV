import { spawn } from "node:child_process";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

import { readStdin, str } from "../lib/args";
import { createClient } from "../lib/client";
import type { Command, Context } from "../lib/command";
import { removeProfile, saveProfile } from "../lib/config";
import { CliError, EXIT, NojvApiError, UsageError } from "../lib/errors";

function openBrowser(target: string, server: string): void {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== new URL(server).origin)
    return;
  const href = url.href;
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [href]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", href]]
        : ["xdg-open", [href]];
  spawn(cmd, args, { detached: true, stdio: "ignore" })
    .on("error", () => undefined)
    .unref();
}

async function deviceLogin(ctx: Context, noBrowser: boolean): Promise<string> {
  const anon = await ctx.anonClient();
  const grant = await anon.deviceAuthorizations.start({
    clientName: `nojv on ${hostname()}`.slice(0, 80),
  });
  ctx.info(`Open ${grant.verificationUri} and enter the code ${grant.userCode}`);
  ctx.info(`Or go straight to ${grant.verificationUriComplete}`);
  if (!noBrowser && process.stdout.isTTY) {
    openBrowser(grant.verificationUriComplete, await ctx.url());
  }
  ctx.info("Waiting for approval...");
  let interval = grant.interval;
  const deadline = Date.now() + grant.expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(interval * 1000);
    try {
      const issued = await anon.deviceAuthorizations.token({ deviceCode: grant.deviceCode });
      return issued.accessToken;
    } catch (error) {
      if (error instanceof CliError && error.code === "network_error") continue;
      if (!(error instanceof NojvApiError)) throw error;
      if (error.code === "authorization_pending" || error.status >= 500) continue;
      if (error.code === "expired_token") break;
      if (error.code === "slow_down") {
        interval += 5;
        continue;
      }
      if (error.status === 429) {
        await sleep((error.retryAfterSec ?? interval) * 1000);
        continue;
      }
      if (error.code === "access_denied") {
        throw new CliError("The sign-in was denied in the browser.", EXIT.auth, error.code);
      }
      throw error;
    }
  }
  throw new CliError(
    "The sign-in code expired. Run `nojv auth login` again.",
    EXIT.auth,
    "expired_token",
  );
}

export const authCommands: Command[] = [
  {
    path: ["auth", "login"],
    summary: "Sign in through the browser, or store a token with --token / --with-token",
    usage: "[--token <token> | --with-token] [--no-browser]",
    options: {
      token: { type: "string", description: "Store this API token instead of signing in" },
      "with-token": { type: "boolean", description: "Read the API token from stdin" },
      "no-browser": {
        type: "boolean",
        description: "Print the sign-in link without opening it",
      },
    },
    async run(ctx, values) {
      let token = str(values, "token")?.trim();
      if (values["with-token"]) token = (await readStdin()).trim();
      if (token === "") throw new UsageError("The token is empty.");
      token ??= await deviceLogin(ctx, values["no-browser"] === true);

      const url = await ctx.url();
      const me = await createClient({ url, token }).me.get();
      await saveProfile(ctx.profileName, { url, token, username: me.username ?? undefined });
      ctx.out(`Signed in to ${url} as ${me.username ?? me.name}.`);
      return { url, profile: ctx.profileName, user: me };
    },
  },
  {
    path: ["auth", "logout"],
    summary: "Forget the stored credential on this machine",
    async run(ctx) {
      const removed = await removeProfile(ctx.profileName);
      ctx.out(
        removed
          ? `Signed out of profile ${ctx.profileName}. Revoke the sign-in under Account → CLI sign-ins if the device is lost.`
          : `Profile ${ctx.profileName} was not signed in.`,
      );
      return { profile: ctx.profileName, removed };
    },
  },
  {
    path: ["auth", "whoami"],
    summary: "Show the signed-in account",
    async run(ctx) {
      const me = await (await ctx.client()).me.get();
      const url = await ctx.url();
      ctx.out(`${me.username ?? "-"} (${me.name}) on ${url}, role ${me.platformRole}`);
      return { url, profile: ctx.profileName, user: me };
    },
  },
];
