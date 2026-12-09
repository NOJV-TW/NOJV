export function gradingContext(input: {
  assignmentId?: string | undefined;
  examId?: string | undefined;
}): { type: "assignment"; assignmentId: string } | { type: "exam"; examId: string } {
  return input.assignmentId !== undefined
    ? { type: "assignment", assignmentId: input.assignmentId }
    : { type: "exam", examId: input.examId ?? "" };
}

export function gradingRow(row: {
  id: string;
  courseMembershipId: string;
  problemId: string;
  assessmentId: string | null;
  examId: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    courseMembershipId: row.courseMembershipId,
    problemId: row.problemId,
    assignmentId: row.assessmentId,
    examId: row.examId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function gradingStudent(row: {
  membership: {
    pendingUsername: string | null;
    user: { username: string | null; name: string } | null;
  };
  problem: { title: string };
}) {
  return {
    username: row.membership.user?.username ?? row.membership.pendingUsername,
    name: row.membership.user?.name ?? null,
    problemTitle: row.problem.title,
  };
}
