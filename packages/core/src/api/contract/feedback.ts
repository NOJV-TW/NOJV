import { z } from "zod";

import { feedbackUpsertSchema } from "../../schemas/feedback";
import { scoreOverrideContextSchema } from "../../schemas/score-override";
import { cli, page } from "../base";
import { feedbackListItemSchema, feedbackSchema, gradingContextQuery } from "./overrides";

const tags = ["Grading"];

export const feedback = {
  list: cli
    .route({
      method: "GET",
      path: "/feedback",
      tags,
      summary: "Grading feedback in an assignment or exam",
    })
    .input(gradingContextQuery)
    .output(page(feedbackListItemSchema)),
  put: cli
    .route({
      method: "PUT",
      path: "/feedback",
      tags,
      summary: "Write or replace the feedback for one student and problem",
    })
    .input(feedbackUpsertSchema.extend({ context: scoreOverrideContextSchema }))
    .output(feedbackSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/feedback/{id}",
      tags,
      summary: "Remove grading feedback",
      successStatus: 204,
    })
    .input(z.object({ id: z.string().trim().min(1).max(128) })),
};
