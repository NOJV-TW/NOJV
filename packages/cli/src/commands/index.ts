import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { examCommands } from "./exams";

export const commands: Command[] = [...authCommands, ...examCommands];
