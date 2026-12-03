import { createHash } from "node:crypto";

type ScheduledActivity = (
  { _count: { problems: number } } | { problems: readonly unknown[] }
) & {
  id: string;
  dueAt: Date | null;
  title: string;
};

function problemCount(activity: ScheduledActivity) {
  return "problems" in activity ? activity.problems.length : activity._count.problems;
}

export function courseScheduleRevision(
  assignments: (ScheduledActivity & { opensAt: Date; closesAt: Date })[],
  exams: (ScheduledActivity & { startsAt: Date; endsAt: Date })[],
) {
  const rows = [
    ...assignments.map((a) => [
      `assignment:${a.id}`,
      a.title,
      a.opensAt,
      a.dueAt,
      a.closesAt,
      problemCount(a),
    ]),
    ...exams.map((e) => [
      `exam:${e.id}`,
      e.title,
      e.startsAt,
      e.dueAt,
      e.endsAt,
      problemCount(e),
    ]),
  ]
    .map((row) => JSON.stringify(row))
    .sort();
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}
