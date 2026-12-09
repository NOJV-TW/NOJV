import { z } from "zod";

import {
  plagiarismContextTypeSchema,
  plagiarismFlagCreateSchema,
} from "../../schemas/plagiarism";
import { cli, idParam, isoDate, page } from "../base";

const tags = ["Plagiarism"];
const ref = z.string().trim().min(1).max(128);

const contextParams = z.object({ contextId: ref, contextType: plagiarismContextTypeSchema });

export const plagiarismPairSchema = z.object({
  pairKey: z.string(),
  problemId: z.string(),
  userId1: z.string(),
  userId2: z.string(),
  similarity: z.number(),
  longest: z.number(),
  overlap: z.number(),
});

export const plagiarismFlagSchema = z.object({
  id: z.string(),
  contextType: plagiarismContextTypeSchema,
  contextId: z.string(),
  pairKey: z.string(),
  flaggedBy: z.string(),
  flaggedAt: isoDate,
  note: z.string().nullable(),
});

export const plagiarismReportSchema = z.object({
  status: z.enum(["pending", "running", "completed", "failed"]),
  reportUrl: z.string().nullable(),
  triggeredAt: isoDate.nullable(),
  completedAt: isoDate.nullable(),
  pairs: z.array(plagiarismPairSchema),
  flags: z.array(plagiarismFlagSchema.omit({ contextType: true, contextId: true })),
});

export const plagiarism = {
  listReports: cli
    .route({
      method: "GET",
      path: "/plagiarism/{contextId}/reports",
      tags,
      summary: "Similarity report of an assignment, exam or contest",
    })
    .input(contextParams)
    .output(page(plagiarismReportSchema)),
  run: cli
    .route({
      method: "POST",
      path: "/plagiarism/{contextId}/reports",
      tags,
      summary: "Run similarity detection over the accepted submissions",
      successStatus: 202,
      outputStructure: "detailed",
    })
    .input(contextParams)
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: z.object({
          contextType: plagiarismContextTypeSchema,
          contextId: z.string(),
          status: z.literal("pending"),
        }),
      }),
    ),
  source: cli
    .route({
      method: "GET",
      path: "/plagiarism/{contextId}/sources/{userId}/{problemId}",
      tags,
      summary: "Source a student's report entry was compared on",
    })
    .input(contextParams.extend({ userId: ref, problemId: ref }))
    .output(
      z.object({
        submissionId: z.string(),
        files: z.array(z.object({ path: z.string(), content: z.string() })),
      }),
    ),
  flag: cli
    .route({
      method: "POST",
      path: "/plagiarism-flags",
      tags,
      summary: "Flag a pair as reviewed, with an optional note",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(plagiarismFlagCreateSchema)
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: plagiarismFlagSchema,
      }),
    ),
  unflag: cli
    .route({
      method: "DELETE",
      path: "/plagiarism-flags/{id}",
      tags,
      summary: "Remove a pair flag",
      successStatus: 204,
    })
    .input(idParam),
};
