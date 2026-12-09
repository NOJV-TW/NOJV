import type { Command } from "../lib/command";
import { authCommands } from "./auth";

export const commands: Command[] = [...authCommands];
