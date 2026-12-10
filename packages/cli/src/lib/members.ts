import type { NojvClient } from "./client";
import { CliError, EXIT } from "./errors";

export async function membershipFor(client: NojvClient, courseId: string, username: string) {
  const { items } = await client.courses.members({ courseId });
  const member = items.find((m) => m.username === username);
  if (!member) {
    throw new CliError(`${username} is not a member of this course.`, EXIT.error, "not_found");
  }
  return member;
}
