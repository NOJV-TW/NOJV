#!/usr/bin/env node
import { parseArgs } from "node:util";

import { version } from "../package.json";
import { commands } from "./commands";
import { Context, type Command, type Values } from "./lib/command";
import { errorBody, exitCodeFor, NojvApiError, UsageError } from "./lib/errors";
import { notifyIfOutdated } from "./lib/update-check";

const GLOBAL_HELP = `nojv ${version}: the NOJV online judge from your terminal

Usage: nojv <command> [options]

Global options:
  --json             Print one JSON document on stdout
  --profile <name>   Credential profile (default: $NOJV_PROFILE or "default")
  --url <url>        Server (default: $NOJV_URL, the profile's server, or https://nojv.tw)
  -h, --help         Show help
  -v, --version      Show the version

Exit codes: 0 ok, 1 error, 2 invalid input, 3 unauthenticated or forbidden, 4 rate-limited`;

function usageLine(command: Command): string {
  return `Usage: nojv ${command.path.join(" ")} ${command.usage ?? ""}`.trimEnd();
}

function placeholder(command: Command, name: string): string {
  const usageText = command.usage ?? "";
  const start = new RegExp(`--${name} `).exec(usageText);
  if (!start) return "<value>";
  let depth = 0;
  let shown = "";
  for (const char of usageText.slice(start.index + start[0].length)) {
    if (char === "<" || char === "[") depth++;
    else if (char === ">" || char === "]") depth--;
    if (depth < 0 || (depth === 0 && (char === " " || char === ")"))) break;
    shown += char;
  }
  return shown.replace(/\.\.\.$/, "");
}

function usage(command: Command): string {
  const options = Object.entries(command.options ?? {}).map(([name, o]) => [
    `--${name}${o.type === "string" ? ` ${placeholder(command, name)}` : ""}${o.multiple ? "..." : ""}`,
    o.description ?? "",
  ]);
  const width = Math.max(0, ...options.map(([flag = ""]) => flag.length));
  return [
    usageLine(command),
    "",
    command.summary,
    ...(options.length > 0
      ? [
          "",
          "Options:",
          ...options.map(([flag = "", text = ""]) =>
            `  ${flag.padEnd(width)}  ${text}`.trimEnd(),
          ),
        ]
      : []),
    "",
    "Global options (--json, --profile, --url) are listed under `nojv --help`.",
  ].join("\n");
}

function matching(prefix: string[]): Command[] {
  return commands.filter((c) => prefix.every((p, i) => c.path[i] === p));
}

function commandList(prefix: string[] = []): string {
  const rows = matching(prefix).map((c) => [c.path.join(" "), c.summary] as const);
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
  let problem: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    const [flag = "", inline] = arg.split(/=(.*)/s);
    if (arg === "--json") global.json = true;
    else if (arg === "-h" || arg === "--help") global.help = true;
    else if (arg === "-v" || arg === "--version") global.version = true;
    else if (flag === "--profile" || flag === "--url") {
      const next = argv[i + 1];
      const value = inline ?? (next?.startsWith("-") ? undefined : next);
      if (inline === undefined && value !== undefined) i++;
      if (value) global[flag === "--profile" ? "profile" : "url"] = value;
      else problem ??= `${flag} needs a value.`;
    } else rest.push(arg);
  }
  return { global, rest, problem };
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

function knownPrefix(words: string[]): string[] {
  let prefix: string[] = [];
  for (const word of words) {
    const next = [...prefix, word];
    if (matching(next).length === 0) break;
    prefix = next;
  }
  return prefix;
}

function parseOptions(command: Command, args: string[]) {
  try {
    return parseArgs({
      args,
      options: command.options ?? {},
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\n\n${usageLine(command)}`);
  }
}

let json = false;

async function main(): Promise<number> {
  const { global, rest, problem } = takeGlobal(process.argv.slice(2));
  json = global.json;
  if (problem) throw new UsageError(problem);
  if (global.version) {
    process.stdout.write(json ? `${JSON.stringify({ version })}\n` : `${version}\n`);
    return 0;
  }
  if (rest.length === 0) {
    process.stdout.write(`${GLOBAL_HELP}\n\nCommands:\n${commandList()}\n`);
    return 0;
  }
  const found = findCommand(rest);
  if (!found) {
    const prefix = knownPrefix(rest);
    if (prefix.length === 0) {
      throw new UsageError(`Unknown command: nojv ${rest.join(" ")}. Run \`nojv --help\`.`);
    }
    const listing = `Commands under nojv ${prefix.join(" ")}:\n${commandList(prefix)}`;
    if (prefix.length === rest.length && (!json || global.help)) {
      process.stdout.write(`${listing}\n`);
      return 0;
    }
    throw new UsageError(
      `${prefix.length === rest.length ? "Incomplete" : "Unknown"} command: nojv ${rest.join(" ")}.\n\n${listing}`,
    );
  }
  const { command, consumed } = found;
  if (global.help) {
    process.stdout.write(`${usage(command)}\n`);
    return 0;
  }
  const parsed = parseOptions(command, rest.slice(consumed));
  const extra = parsed.positionals.slice(command.positionals ?? 0);
  if (extra.length > 0) {
    throw new UsageError(`Unexpected argument: ${extra.join(" ")}\n\n${usageLine(command)}`);
  }
  const ctx = new Context(
    json,
    global.profile ?? process.env.NOJV_PROFILE ?? "default",
    global.url,
  );
  const result = await command.run(ctx, parsed.values as Values, parsed.positionals);
  if (json) process.stdout.write(`${JSON.stringify(result ?? null, null, 2)}\n`);
  return ctx.exitCode;
}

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
      const issues = error.problem.issues;
      if (Array.isArray(issues)) {
        for (const issue of issues as { path?: (string | number)[]; message: string }[]) {
          process.stderr.write(`  ${issue.path?.join(".") ?? ""}: ${issue.message}\n`);
        }
      }
    } else {
      process.stderr.write(
        `error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
    process.exitCode = exitCodeFor(error);
  });
