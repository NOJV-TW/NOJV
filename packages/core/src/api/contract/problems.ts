import { z } from "zod";

import { problemSampleSchema } from "../../schemas/problem";
import { judgeTypes, problemTypes, supportedLanguages } from "../../types";
import { cli, cursorParam, idParam, limitParam, page } from "../base";

const tags = ["Problems"];
const difficulty = z.enum(["easy", "medium", "hard"]);

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .optional()
    .transform((raw) =>
      raw
        ? raw
            .split(",")
            .map((v) => v.trim())
            .filter((v): v is T[number] => (values as readonly string[]).includes(v))
        : undefined,
    );

export const problemCardSchema = z.object({
  id: z.string(),
  displayId: z.number().nullable(),
  title: z.string(),
  difficulty,
  tags: z.array(z.string()),
  type: z.enum(problemTypes),
  judgeType: z.enum(judgeTypes),
  acceptanceRate: z.number(),
  totalSubmissions: z.number(),
  bookmarked: z.boolean(),
  status: z.enum(["ac", "attempted"]).nullable(),
});

export const problemSchema = z.object({
  id: z.string(),
  displayId: z.number().nullable(),
  title: z.string(),
  difficulty,
  tags: z.array(z.string()),
  type: z.enum(problemTypes),
  judgeType: z.enum(judgeTypes),
  status: z.enum(["draft", "published"]),
  visibility: z.enum(["public", "private"]),
  statement: z.string(),
  inputFormat: z.string(),
  outputFormat: z.string(),
  interactionFormat: z.string(),
  timeLimitMs: z.number(),
  memoryLimitMb: z.number(),
  totalScore: z.number(),
  samples: z.array(problemSampleSchema),
  starterByLanguage: z.record(z.string(), z.string()),
  allowedLanguages: z.array(z.enum(supportedLanguages)),
  bookmarked: z.boolean(),
  workspaceFiles: z.array(
    z.object({
      language: z.string(),
      path: z.string(),
      content: z.string(),
      visibility: z.enum(["editable", "readonly"]),
    }),
  ),
});

const problemRef = z.string().trim().min(1).max(128);

export const problems = {
  list: cli
    .route({ method: "GET", path: "/problems", tags, summary: "Browse problems" })
    .input(
      z.object({
        q: z.string().trim().max(200).optional(),
        difficulty: difficulty.optional(),
        tags: z.string().max(500).optional(),
        types: csv(problemTypes),
        judge: csv(judgeTypes),
        status: z.enum(["solved", "attempted", "untried", "bookmarked"]).optional(),
        sort: z.enum(["asc", "desc"]).default("asc"),
        limit: limitParam,
        cursor: cursorParam,
      }),
    )
    .output(
      page(problemCardSchema).extend({
        totalCount: z.number(),
        statusCounts: z
          .object({
            all: z.number(),
            solved: z.number(),
            attempted: z.number(),
            untried: z.number(),
            bookmarked: z.number(),
          })
          .nullable(),
      }),
    ),
  get: cli
    .route({
      method: "GET",
      path: "/problems/{id}",
      tags,
      summary: "Read a problem, alone or as part of an assignment or contest",
    })
    .input(
      z.object({
        id: problemRef,
        assignmentId: z.string().trim().min(1).max(128).optional(),
        contestId: z.string().trim().min(1).max(128).optional(),
      }),
    )
    .output(problemSchema),
  create: cli
    .route({
      method: "POST",
      path: "/problems",
      tags,
      summary: "Create a draft problem",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(z.strictObject({ mode: z.enum(["standard", "advanced"]).default("standard") }))
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: z.object({ id: z.string(), mode: z.enum(["standard", "advanced"]) }),
      }),
    ),
  delete: cli
    .route({
      method: "DELETE",
      path: "/problems/{id}",
      tags,
      summary: "Delete a draft problem",
      successStatus: 204,
    })
    .input(idParam)
    .output(z.void()),
  bookmark: cli
    .route({
      method: "PUT",
      path: "/problems/{id}/bookmark",
      tags,
      summary: "Bookmark or unbookmark a problem",
    })
    .input(idParam.extend({ bookmarked: z.boolean() }))
    .output(z.object({ bookmarked: z.boolean() })),
  advancedScaffold: cli
    .route({
      method: "GET",
      path: "/problems/advanced-scaffold",
      tags,
      summary: "Starter bundle for an advanced problem",
    })
    .output(z.file()),
};
