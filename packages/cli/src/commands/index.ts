import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { clarificationCommands, contestCommands } from "./contests";
import { examCommands } from "./exams";
import { judgeCommands } from "./judge";
import { plagiarismCommands } from "./plagiarism";
import { postCommands } from "./posts";
import { problemAuthoringCommands } from "./problem-authoring";
import { studentCommands } from "./student";
import { updateCommands } from "./update";

export const commands: Command[] = [
  ...authCommands,
  ...studentCommands,
  ...judgeCommands,
  ...problemAuthoringCommands,
  ...postCommands,
  ...contestCommands,
  ...clarificationCommands,
  ...examCommands,
  ...plagiarismCommands,
  ...updateCommands,
];
