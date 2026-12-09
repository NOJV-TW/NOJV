import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { studentCommands } from "./student";

export const commands: Command[] = [...authCommands, ...studentCommands];
