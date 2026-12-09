import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { judgeCommands } from "./judge";

export const commands: Command[] = [...authCommands, ...judgeCommands];
