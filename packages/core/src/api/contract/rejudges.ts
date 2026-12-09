import { z } from "zod";

import { cli, page } from "../base";

const tags = ["Rejudges"];
const id = z.string().trim().min(1).max(128);
const workflowIdParam = z.object({ workflowId: z.string().trim().min(1).max(512) });

export const rejudgeProgressSchema = z.object({
  status: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  completed: z.number().int(),
  total: z.number().int(),
});

const scope = {
  assignmentId: id.optional(),
  contestId: id.optional(),
  examId: id.optional(),
};

export const rejudgeStartSchema = z.union([
  z.strictObject({ submissionId: id }),
  z.strictObject({
    problemId: id,
    ...scope,
    userIds: z.array(id).max(1_000).optional(),
    since: z.iso.datetime().optional(),
    until: z.iso.datetime().optional(),
  }),
]);

const cancellation = z.object({ headers: z.object({ location: z.string() }) });

export const rejudges = {
  start: cli
    .route({
      method: "POST",
      path: "/rejudges",
      tags,
      summary: "Rejudge one submission, or a problem's submissions in a context",
      successStatus: 202,
      outputStructure: "detailed",
    })
    .input(rejudgeStartSchema)
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: z.object({ workflowId: z.string(), status: z.literal("queued") }),
      }),
    ),
  list: cli
    .route({
      method: "GET",
      path: "/rejudges",
      tags,
      summary: "Your running batch rejudges for a problem in one context",
    })
    .input(z.object({ problemId: id, ...scope }))
    .output(page(rejudgeProgressSchema.extend({ workflowId: z.string() }))),
  get: cli
    .route({
      method: "GET",
      path: "/rejudges/{workflowId}",
      tags,
      summary: "Rejudge progress",
    })
    .input(workflowIdParam)
    .output(rejudgeProgressSchema),
  cancel: cli
    .route({
      method: "POST",
      path: "/rejudges/{workflowId}/cancellation",
      tags,
      summary: "Cancel a rejudge; 202 while running, 200 once it has already settled",
      successStatus: 202,
      outputStructure: "detailed",
    })
    .input(workflowIdParam)
    .output(
      z.union([
        cancellation.extend({
          status: z.literal(202),
          body: z.object({ status: z.literal("requested") }),
        }),
        cancellation.extend({
          status: z.literal(200),
          body: z.object({ status: z.enum(["completed", "failed", "cancelled"]) }),
        }),
      ]),
    ),
};
