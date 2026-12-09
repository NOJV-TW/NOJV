import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { problemAuthoringCommands } from "./problem-authoring";

export const commands: Command[] = [...authCommands, ...problemAuthoringCommands];
