import type { CourseRollover } from "@nojv/core";

export function rolloverTarget(newTitle: string, scheduleRevision: string): CourseRollover {
  return {
    newTitle,
    academicYear: 115,
    semester: 1,
    sourceStart: "2026-09-01",
    targetStart: "2026-09-01",
    adjustments: {},
    scheduleRevision,
  };
}
