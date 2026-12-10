import { z } from "zod";

import { judgeProgramSourceViewSchema } from "../../judge/test-judge-program";
import { judgeConfigSchema, judgeScriptLanguageSchema } from "../../schemas/judge-config";
import {
  problemBasicInfoSchema,
  problemSampleSchema,
  problemTestcaseSetCreateSchema,
  problemWorkspaceFileSchema,
  problemWorkspaceUpdateSchema,
  testcaseSetUpdateSchema,
  testcaseUpdateSchema,
} from "../../schemas/problem";
import { submissionContextSchema } from "../../schemas/submission";
import {
  judgeTypes,
  problemStatusSchema,
  problemTags,
  problemTypes,
  problemVisibilitySchema,
  supportedLanguages,
} from "../../types";
import { cli, cursorParam, idParam, limitParam, op, page } from "../base";

const tags = ["Problems"];
const authoringTags = ["Problem authoring"];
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
  compare: z.object({ caseSensitive: z.boolean(), floatTolerance: z.number().nullable() }),
  advancedRequiredPaths: z.array(z.string()),
  workspaceFiles: z.array(
    z.object({
      language: z.string(),
      path: z.string(),
      content: z.string(),
      visibility: z.enum(["editable", "readonly"]),
    }),
  ),
});

export const editableProblemSchema = z.object({
  id: z.string(),
  displayId: z.number().nullable(),
  title: z.string(),
  difficulty,
  tags: z.array(z.string()),
  type: z.enum(problemTypes),
  judgeType: z.enum(judgeTypes),
  status: problemStatusSchema,
  visibility: problemVisibilitySchema,
});

const imageRef = z.string().trim().min(1).max(500);

export const advancedConfigBodySchema = z.object({
  runImageRef: imageRef,
  gradeImageRef: imageRef,
  networkMode: z.enum(["none", "service"]).default("none"),
  serviceImageRef: imageRef.optional(),
  maxScore: z.number().int().min(1).max(100_000).default(100),
  requiredPaths: z.array(z.string()).max(50).default([]),
});

export const advancedConfigViewSchema = z.object({
  config: z
    .object({
      runImageRef: z.string(),
      gradeImageRef: z.string(),
      networkMode: z.enum(["none", "service"]),
      serviceImageRef: z.string().nullable(),
      maxScore: z.number().int(),
      requiredPaths: z.array(z.string()),
    })
    .nullable(),
  verified: z.boolean(),
  allowedRegistries: z.array(z.string()),
  registryNamespace: z.string().nullable(),
});

const problemRef = z.string().trim().min(1).max(128);
const childId = z.string().trim().min(1).max(128);
const basicInfo = problemBasicInfoSchema.shape;

export const problemUpdateBodySchema = z.object({
  title: basicInfo.title.optional(),
  statement: basicInfo.statement.optional(),
  inputFormat: basicInfo.inputFormat.optional(),
  outputFormat: basicInfo.outputFormat.optional(),
  interactionFormat: basicInfo.interactionFormat.optional(),
  difficulty: difficulty.optional(),
  tags: z.array(z.enum(problemTags)).max(20).optional(),
  timeLimitMs: basicInfo.timeLimitMs,
  memoryLimitMb: basicInfo.memoryLimitMb,
  samples: basicInfo.samples,
  visibility: basicInfo.visibility,
  adminMayPublish: basicInfo.adminMayPublish,
  status: problemStatusSchema.optional(),
});

export const testcaseSetSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  weight: z.number().int(),
  ordinal: z.number().int(),
  testcases: z.array(
    z.object({
      id: z.string(),
      ordinal: z.number().int(),
      inputSize: z.number().int(),
      outputSize: z.number().int().nullable(),
    }),
  ),
});

export const judgeScriptSchema = z.object({
  language: judgeScriptLanguageSchema,
  content: z.string(),
});

const judgeScriptInput = idParam.extend({
  language: judgeScriptLanguageSchema,
  content: z
    .string()
    .min(1)
    .max(5 * 1024 * 1024),
});

const scriptOps = (role: "checker" | "interactor", judgeType: string) => ({
  get: cli
    .route({
      method: "GET",
      path: `/problems/{id}/${role}`,
      tags: authoringTags,
      summary: `Read the ${role} script`,
    })
    .input(idParam)
    .output(judgeScriptSchema),
  set: cli
    .route({
      method: "PUT",
      path: `/problems/{id}/${role}`,
      tags: authoringTags,
      summary: `Replace the ${role} script and switch to ${judgeType} judging`,
      successStatus: 204,
    })
    .input(judgeScriptInput)
    .output(z.void()),
});

const checkerOps = scriptOps("checker", "checker");
const interactorOps = scriptOps("interactor", "interactive");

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
  listEditable: cli
    .route({
      method: "GET",
      path: "/problems/editable",
      tags,
      summary: "Problems you can edit, including drafts and private problems",
    })
    .input(z.object({ sort: z.enum(["asc", "desc"]).default("asc") }))
    .output(page(editableProblemSchema)),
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
  update: cli
    .route({
      method: "PATCH",
      path: "/problems/{id}",
      tags: authoringTags,
      summary:
        "Edit metadata, statement, limits, samples, tags, visibility or publish; making a private problem public publishes a public copy and returns its id",
    })
    .input(idParam.extend(problemUpdateBodySchema.shape))
    .output(z.object({ id: z.string() })),
  setJudgeConfig: cli
    .route({
      method: "PUT",
      path: "/problems/{id}/judge-config",
      tags: authoringTags,
      summary: "Replace the judge configuration and its checker or interactor script",
      successStatus: 204,
    })
    .input(
      idParam.extend({
        judgeConfig: judgeConfigSchema,
        checkerScript: z
          .string()
          .max(5 * 1024 * 1024)
          .optional(),
        interactorScript: z
          .string()
          .max(5 * 1024 * 1024)
          .optional(),
      }),
    )
    .output(z.void()),
  getAdvancedConfig: cli
    .route({
      method: "GET",
      path: "/problems/{id}/advanced-config",
      tags: authoringTags,
      summary:
        "Read an Advanced-mode problem's images, network, max score and required paths, and whether an accepted test run covers them",
    })
    .input(idParam)
    .output(advancedConfigViewSchema),
  setAdvancedConfig: cli
    .route({
      method: "PUT",
      path: "/problems/{id}/advanced-config",
      tags: authoringTags,
      summary:
        "Replace an Advanced-mode draft's digest-pinned images, network, max score and required paths",
      successStatus: 204,
    })
    .input(idParam.extend(advancedConfigBodySchema.shape))
    .output(z.void()),
  getChecker: checkerOps.get,
  setChecker: checkerOps.set,
  getInteractor: interactorOps.get,
  setInteractor: interactorOps.set,
  getWorkspace: cli
    .route({
      method: "GET",
      path: "/problems/{id}/workspace",
      tags: authoringTags,
      summary: "Read the starter workspace files",
    })
    .input(idParam)
    .output(z.object({ files: z.array(problemWorkspaceFileSchema) })),
  setWorkspace: cli
    .route({
      method: "PUT",
      path: "/problems/{id}/workspace",
      tags: authoringTags,
      summary: "Replace the starter workspace files, runtime and problem type",
    })
    .input(idParam.extend(problemWorkspaceUpdateSchema.shape))
    .output(z.object({ fileCount: z.number().int() })),
  listTestcaseSets: cli
    .route({
      method: "GET",
      path: "/problems/{id}/testcase-sets",
      tags: authoringTags,
      summary: "List subtasks and their test case sizes",
    })
    .input(idParam)
    .output(page(testcaseSetSchema)),
  createTestcaseSet: cli
    .route({
      method: "POST",
      path: "/problems/{id}/testcase-sets",
      tags: authoringTags,
      summary: "Add a subtask with its test cases",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(idParam.extend(problemTestcaseSetCreateSchema.shape))
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: z.object({ id: z.string(), name: z.string(), caseCount: z.number().int() }),
      }),
    ),
  updateTestcaseSet: cli
    .route({
      method: "PATCH",
      path: "/problems/{id}/testcase-sets/{setId}",
      tags: authoringTags,
      summary: "Change a subtask's description or weight",
    })
    .input(idParam.extend({ setId: childId, ...testcaseSetUpdateSchema.shape }))
    .output(z.object({ id: z.string(), description: z.string(), weight: z.number().int() })),
  deleteTestcaseSet: cli
    .route({
      method: "DELETE",
      path: "/problems/{id}/testcase-sets/{setId}",
      tags: authoringTags,
      summary: "Delete a subtask and its test cases",
      successStatus: 204,
    })
    .input(idParam.extend({ setId: childId }))
    .output(z.void()),
  getTestcase: op
    .route({
      method: "GET",
      path: "/problems/{id}/testcases/{testcaseId}",
      tags: authoringTags,
      summary: "Read one test case (up to 1 MiB per side)",
    })
    .input(idParam.extend({ testcaseId: childId }))
    .output(z.object({ input: z.string(), output: z.string().nullable() })),
  updateTestcase: cli
    .route({
      method: "PATCH",
      path: "/problems/{id}/testcases/{testcaseId}",
      tags: authoringTags,
      summary: "Replace a test case's input or output",
      successStatus: 204,
    })
    .input(idParam.extend({ testcaseId: childId, ...testcaseUpdateSchema.shape }))
    .output(z.void()),
  deleteTestcase: cli
    .route({
      method: "DELETE",
      path: "/problems/{id}/testcases/{testcaseId}",
      tags: authoringTags,
      summary: "Delete one test case",
      successStatus: 204,
    })
    .input(idParam.extend({ testcaseId: childId }))
    .output(z.void()),
  testcaseArchive: cli
    .route({
      method: "GET",
      path: "/problems/{id}/testcase-archive",
      tags: authoringTags,
      summary: "Download every test case as a zip",
      outputStructure: "detailed",
    })
    .input(idParam)
    .output(
      z.object({
        headers: z.object({ "content-disposition": z.string(), "cache-control": z.string() }),
        body: z.file(),
      }),
    ),
  exportBundle: cli
    .route({
      method: "GET",
      path: "/problems/{id}/bundle",
      tags: authoringTags,
      summary: "Download the problem bundle (test cases, workspace, checker, interactor)",
    })
    .input(idParam)
    .output(z.file()),
  importBundle: cli
    .route({
      method: "PUT",
      path: "/problems/{id}/bundle",
      tags: authoringTags,
      summary: "Replace test cases, workspace, checker and interactor from a bundle zip",
      inputStructure: "detailed",
    })
    .input(z.object({ params: idParam, body: z.file() }))
    .output(
      z.object({
        id: z.string(),
        testcaseCount: z.number().int(),
        workspaceCount: z.number().int(),
      }),
    ),
  uploadImage: cli
    .route({
      method: "POST",
      path: "/problems/{id}/images",
      tags: authoringTags,
      summary: "Upload an image, or copy one from an HTTPS URL, into the problem's storage",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(
      idParam.extend({
        image: z.file().optional(),
        url: z.string().trim().max(2048).optional(),
      }),
    )
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: z.object({ url: z.string() }),
      }),
    ),
  fork: cli
    .route({
      method: "POST",
      path: "/problems/{id}/forks",
      tags: authoringTags,
      summary: "Copy a problem into a new private draft you own",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(idParam)
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: z.object({ id: z.string() }),
      }),
    ),
  judgeProgram: cli
    .route({
      method: "GET",
      path: "/problems/{id}/judge-program",
      tags,
      summary: "Checker or interactor source for local judging in a context",
    })
    .input(idParam.extend({ context: submissionContextSchema }))
    .output(judgeProgramSourceViewSchema),
};
