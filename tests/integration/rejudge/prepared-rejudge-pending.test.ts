import { beforeEach, describe, expect, it } from "vitest";
import { isSubmissionOperationActive } from "@nojv/core";
import { submissionDomain } from "@nojv/application";
import { prismaAdapterClient as db } from "@nojv/db";
import {
  createTestProblem,
  createTestSubmission,
  createTestUser,
} from "../../fixtures/factories";

beforeEach(() => {
  process.env.SANDBOX_IMAGE = "sandbox@sha256:" + "a".repeat(64);
});

describe("prepared rejudge pending state", () => {
  it("keeps the old verdict and reports the submission as active through its execution", async () => {
    const teacher = await createTestUser({ platformRole: "teacher" });
    const student = await createTestUser();
    const problem = await createTestProblem({ authorId: teacher.id });
    const submission = await createTestSubmission({
      userId: student.id,
      problemId: problem.id,
      status: "accepted",
      score: 100,
    });
    const actor = {
      userId: student.id,
      username: student.username!,
      email: student.email,
      displayName: student.name,
      platformRole: "student" as const,
    };

    const { workflowId } = await submissionDomain.dispatchRejudge(
      { mode: "single", submissionId: submission.id, triggeredByUserId: teacher.id },
      { userId: teacher.id, platformRole: "teacher" },
    );

    const work = await db.durableWork.findUniqueOrThrow({
      where: { kind_dedupeKey: { kind: "submission.rejudge.dispatch", dedupeKey: workflowId } },
    });
    expect(work.payload).toMatchObject({ prepared: true });

    const operation = await submissionDomain.getSubmissionOperation(actor, submission.id);
    expect(operation).toMatchObject({ status: "accepted", execution: { state: "queued" } });
    expect(isSubmissionOperationActive(operation)).toBe(true);

    const pending = await submissionDomain.listPendingSubmissionOperations(actor);
    expect(pending.items.map((item) => item.submissionId)).toEqual([submission.id]);
    expect(isSubmissionOperationActive(pending.items[0]!)).toBe(true);
  });
});
