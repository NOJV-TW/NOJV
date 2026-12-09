import type { ParseArgsOptionsConfig } from "node:util";

import { createClient, DEFAULT_URL, type NojvClient } from "../sdk/client";
import { version } from "../../package.json";
import { loadProfile, type Profile } from "./config";
import { CliError, EXIT } from "./errors";

export type Values = Record<string, string | boolean | string[] | undefined>;

export interface Command {
  path: string[];
  summary: string;
  usage?: string;
  options?: ParseArgsOptionsConfig;
  run(ctx: Context, values: Values, positionals: string[]): Promise<unknown>;
}

export const CLIENT_ID = `cli/${version}`;

export class Context {
  constructor(
    readonly json: boolean,
    readonly profileName: string,
    private readonly urlFlag: string | undefined,
    readonly cwd = process.cwd(),
  ) {}

  private profile: Profile | null | undefined;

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
    return (
      this.urlFlag ??
      process.env.NOJV_URL ??
      (await this.loadProfile())?.url ??
      DEFAULT_URL
    ).replace(/\/+$/, "");
  }

  async anonClient(): Promise<NojvClient> {
    return createClient({ url: await this.url(), client: CLIENT_ID });
  }

  async client(): Promise<NojvClient> {
    const token = process.env.NOJV_TOKEN ?? (await this.loadProfile())?.token;
    if (!token) {
      throw new CliError("Not signed in. Run `nojv auth login`.", EXIT.auth, "unauthenticated");
    }
    return createClient({ url: await this.url(), token, client: CLIENT_ID });
  }
}
