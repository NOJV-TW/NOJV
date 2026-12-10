import { TAIPEI_OFFSET_MS } from "@nojv/core";

export function taipeiWallDate(instant: Date): Date {
  return new Date(instant.getTime() + TAIPEI_OFFSET_MS);
}
