import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { clarificationCommands, contestCommands } from "./contests";

export const commands: Command[] = [
  ...authCommands,
  ...contestCommands,
  ...clarificationCommands,
];
