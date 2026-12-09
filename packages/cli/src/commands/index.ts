import type { Command } from "../lib/command";
import { authCommands } from "./auth";
import { courseStaffCommands } from "./courses";

export const commands: Command[] = [...authCommands, ...courseStaffCommands];
