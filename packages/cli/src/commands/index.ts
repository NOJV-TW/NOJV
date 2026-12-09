import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { studentCommands } from "./student";
import { updateCommands } from "./update";

export const commands: Command[] = [...authCommands, ...studentCommands, ...updateCommands];
