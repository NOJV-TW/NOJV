import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { examCommands } from "./exams";
import { studentCommands } from "./student";
import { updateCommands } from "./update";

export const commands: Command[] = [
  ...authCommands,
  ...studentCommands,
  ...examCommands,
  ...updateCommands,
];
