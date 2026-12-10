import { createClient, DEFAULT_URL, type NojvClient } from "./client";
import { loadProfile, type Profile } from "./config";
import { CliError, EXIT, UsageError } from "./errors";

export type Values = Record<string, string | boolean | string[] | undefined>;

export interface Option {
  type: "string" | "boolean";
  multiple?: boolean;
  short?: string;
  description?: string;
}

export interface Command {
  path: string[];
  summary: string;
  usage?: string;
  positionals?: number;
  options?: Record<string, Option>;
  run(ctx: Context, values: Values, positionals: string[]): Promise<unknown>;
}

export function confirm<T extends object>(
  ctx: Context,
  values: Values,
  action: string,
  result: T,
): (T & { dryRun: true }) | null {
  if (values.yes === true) return null;
  ctx.out(`Would ${action}. Run again with --yes to do it.`);
  return { ...result, dryRun: true };
}

export class Context {
  constructor(
    readonly json: boolean,
    readonly profileName: string,
    private readonly urlFlag: string | undefined,
    readonly cwd = process.cwd(),
  ) {}

  private profile: Profile | null | undefined;

  exitCode: number = EXIT.ok;

  out(text = ""): void {
    if (!this.json) process.stdout.write(`${text}\n`);
  }

  info(text: string): void {
    process.stderr.write(`${text}\n`);
  }

  async loadProfile(): Promise<Profile | null> {
    if (this.profile === undefined) this.profile = await loadProfile(this.profileName);
    return this.profile;
  }

  async url(): Promise<string> {
    const raw =
      this.urlFlag ?? process.env.NOJV_URL ?? (await this.loadProfile())?.url ?? DEFAULT_URL;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new UsageError(`Invalid server URL: ${raw}`);
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
      throw new UsageError(`The server must use https (http only for localhost): ${raw}`);
    }
    return url.origin;
  }

  async anonClient(): Promise<NojvClient> {
    return createClient({ url: await this.url() });
  }

  async client(): Promise<NojvClient> {
    const url = await this.url();
    const profile = await this.loadProfile();
    const stored = profile && new URL(profile.url).origin === url ? profile.token : undefined;
    const token = process.env.NOJV_TOKEN ?? stored;
    if (!token) {
      const hint = profile ? ` The stored sign-in belongs to ${profile.url}.` : "";
      throw new CliError(
        `Not signed in to ${url}. Run \`nojv auth login\`.${hint}`,
        EXIT.auth,
        "unauthenticated",
      );
    }
    return createClient({ url, token });
  }
}
