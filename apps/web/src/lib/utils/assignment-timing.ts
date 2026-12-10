import { m } from "#lib/paraglide/messages.js";
import { serverClock } from "./datetime.js";

interface AssignmentSchedule {
  status: string;
  opensAt: string | null;
  dueAt: string | null;
  closesAt: string | null;
}

export function assignmentTiming({ status, opensAt, dueAt, closesAt }: AssignmentSchedule) {
  if (status === "draft") return { status: "draft", target: null, label: "" };
  const now = serverClock();
  if (opensAt && now < Date.parse(opensAt))
    return {
      status: "not_started",
      target: opensAt,
      label: m.contestDetail_clockUntilStart(),
    };
  if (!closesAt || now >= Date.parse(closesAt))
    return { status: "closed", target: null, label: "" };
  if (dueAt && now <= Date.parse(dueAt))
    return {
      status: "in_progress",
      target: dueAt,
      label: m.lateSubmission_workspaceDueCountdown(),
    };
  return {
    status: "in_progress",
    target: closesAt,
    label: dueAt ? m.lateSubmission_workspaceLateCountdown() : m.activityVisual_untilClose(),
  };
}
