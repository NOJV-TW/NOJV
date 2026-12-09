import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { plagiarismCommands } from "./plagiarism";
import { postCommands } from "./posts";

export const commands: Command[] = [...authCommands, ...postCommands, ...plagiarismCommands];
