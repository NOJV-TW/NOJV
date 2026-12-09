import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { clarificationCommands, contestCommands } from "./contests";
import { examCommands } from "./exams";
import { judgeCommands } from "./judge";
import { studentCommands } from "./student";
import { updateCommands } from "./update";

export const commands: Command[] = [
  ...authCommands,
  ...studentCommands,
  ...judgeCommands,
  ...contestCommands,
  ...clarificationCommands,
  ...examCommands,
  ...updateCommands,
];
