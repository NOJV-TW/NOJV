import type { Command } from "../lib/command";
import { assignmentCommands } from "./assignments";
import { authCommands } from "./auth";
import { clarificationCommands } from "./clarifications";
import { contestCommands } from "./contests";
import { courseCommands } from "./courses";
import { examCommands } from "./exams";
import { gradingCommands } from "./grading";
import { judgeCommands } from "./judge";
import { plagiarismCommands } from "./plagiarism";
import { postCommands } from "./posts";
import { problemAuthoringCommands } from "./problem-authoring";
import { rejudgeCommands } from "./rejudges";
import { studentCommands } from "./student";
import { updateCommands } from "./update";

export const commands: Command[] = [
  ...authCommands,
  ...studentCommands,
  ...judgeCommands,
  ...courseCommands,
  ...assignmentCommands,
  ...gradingCommands,
  ...rejudgeCommands,
  ...problemAuthoringCommands,
  ...postCommands,
  ...contestCommands,
  ...clarificationCommands,
  ...examCommands,
  ...plagiarismCommands,
  ...updateCommands,
];
