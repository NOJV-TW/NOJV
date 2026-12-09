import { spawn } from "node:child_process";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

import { createClient, NojvApiError } from "../sdk/client";
import { CLIENT_ID, type Command, type Context } from "../lib/command";
import { removeProfile, saveProfile } from "../lib/config";
import { CliError, EXIT, UsageError } from "../lib/errors";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8").trim();
}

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
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore" })
      .on("error", () => undefined)
      .unref();
  } catch {
    // ponytail: the URL is printed anyway, so a missing opener is not an error
  }
}

async function deviceLogin(ctx: Context, noBrowser: boolean): Promise<string> {
  const anon = await ctx.anonClient();
  const grant = await anon.deviceAuthorizations.start({ clientName: `nojv on ${hostname()}` });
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
      if (!(error instanceof NojvApiError)) throw error;
      if (error.code === "authorization_pending") continue;
      if (error.code === "slow_down") {
        interval += 5;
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
      token: { type: "string" },
      "with-token": { type: "boolean" },
      "no-browser": { type: "boolean" },
    },
    async run(ctx, values) {
      let token = typeof values.token === "string" ? values.token.trim() : undefined;
      if (values["with-token"]) token = await readStdin();
      if (token === "") throw new UsageError("The token is empty.");
      token ??= await deviceLogin(ctx, values["no-browser"] === true);

      const url = await ctx.url();
      const me = await createClient({ url, token, client: CLIENT_ID }).me.get();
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
