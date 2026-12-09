#!/usr/bin/env node
import { parseArgs } from "node:util";

import { version } from "../package.json";
import { commands } from "./commands";
import { Context, type Command, type Values } from "./lib/command";
import { errorBody, exitCodeFor, UsageError } from "./lib/errors";
import { notifyIfOutdated } from "./lib/update-check";
import { NojvApiError } from "./sdk/client";

const GLOBAL_HELP = `nojv ${version}: the NOJV online judge from your terminal

Usage: nojv <command> [options]

Global options:
  --json             Print one JSON document on stdout
  --profile <name>   Credential profile (default: $NOJV_PROFILE or "default")
  --url <url>        Server (default: $NOJV_URL, the profile's server, or https://nojv.tw)
  -h, --help         Show help
  -v, --version      Show the version

Exit codes: 0 ok, 1 error, 2 invalid input, 3 unauthenticated or forbidden, 4 rate-limited`;

function usage(command: Command): string {
  const options = Object.entries(command.options ?? {})
    .map(([name, o]) => `  --${name}${o.type === "string" ? " <value>" : ""}`)
    .join("\n");
  return [
    `Usage: nojv ${command.path.join(" ")} ${command.usage ?? ""}`.trimEnd(),
    "",
    command.summary,
    options ? `\nOptions:\n${options}` : "",
  ].join("\n");
}

function commandList(prefix: string[] = []): string {
  const rows = commands
    .filter((c) => prefix.every((p, i) => c.path[i] === p))
    .map((c) => [c.path.join(" "), c.summary] as const);
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, summary]) => `  ${name.padEnd(width)}  ${summary}`).join("\n");
}

function takeGlobal(argv: string[]) {
  const rest: string[] = [];
  const global = {
    json: false,
    help: false,
    version: false,
    profile: undefined as string | undefined,
    url: undefined as string | undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    if (arg === "--json") global.json = true;
    else if (arg === "-h" || arg === "--help") global.help = true;
    else if (arg === "-v" || arg === "--version") global.version = true;
    else if (arg === "--profile" || arg === "--url")
      global[arg.slice(2) as "profile" | "url"] = argv[++i];
    else if (arg.startsWith("--profile=")) global.profile = arg.slice(10);
    else if (arg.startsWith("--url=")) global.url = arg.slice(6);
    else rest.push(arg);
  }
  return { global, rest };
}

function findCommand(words: string[]): { command: Command; consumed: number } | null {
  let best: { command: Command; consumed: number } | null = null;
  for (const command of commands) {
    const n = command.path.length;
    if (n <= words.length && command.path.every((p, i) => words[i] === p)) {
      if (!best || n > best.consumed) best = { command, consumed: n };
    }
  }
  return best;
}

async function main(): Promise<number> {
  const { global, rest } = takeGlobal(process.argv.slice(2));
  if (global.version) {
    process.stdout.write(global.json ? `${JSON.stringify({ version })}\n` : `${version}\n`);
    return 0;
  }
  const found = findCommand(rest);
  if (!found) {
    const known = rest.length > 0 && commands.some((c) => c.path[0] === rest[0]);
    if (global.help || rest.length === 0 || known) {
      process.stdout.write(
        known
          ? `Commands under nojv ${rest[0] ?? ""}:\n${commandList([rest[0] ?? ""])}\n`
          : `${GLOBAL_HELP}\n\nCommands:\n${commandList()}\n`,
      );
      return rest.length === 0 || global.help ? 0 : 2;
    }
    throw new UsageError(`Unknown command: ${rest.join(" ")}. Run \`nojv --help\`.`);
  }
  const { command, consumed } = found;
  if (global.help) {
    process.stdout.write(`${usage(command)}\n`);
    return 0;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: rest.slice(consumed),
      options: command.options ?? {},
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\n\n${usage(command)}`);
  }
  const ctx = new Context(
    global.json,
    global.profile ?? process.env.NOJV_PROFILE ?? "default",
    global.url,
  );
  const result = await command.run(ctx, parsed.values as Values, parsed.positionals);
  if (global.json) process.stdout.write(`${JSON.stringify(result ?? null, null, 2)}\n`);
  return ctx.exitCode;
}

const json = process.argv.includes("--json");
main()
  .then(async (code) => {
    await notifyIfOutdated();
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    if (json) {
      process.stdout.write(`${JSON.stringify(errorBody(error), null, 2)}\n`);
    } else if (error instanceof NojvApiError) {
      const retry = error.retryAfterSec ? ` Retry after ${String(error.retryAfterSec)}s.` : "";
      process.stderr.write(`error [${error.code}]: ${error.message}${retry}\n`);
    } else {
      process.stderr.write(
        `error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
    process.exitCode = exitCodeFor(error);
  });
