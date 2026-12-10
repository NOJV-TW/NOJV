import { z } from "zod";

import {
  languageSchema,
  problemDifficultySchema,
  problemStatusSchema,
  problemTypeSchema,
  problemVisibilitySchema,
  problemTags,
  type Language,
} from "../types";

import { advancedConfigSchema } from "./advanced-mode";
import { judgeConfigSchema, runtimeSchema } from "./judge-config";
import { safeRelativePath } from "./path";
import { requiredPathsSchema } from "./required-paths";
import { MAX_RUN_CASE_FIELD_LEN } from "./submission";

const WORKSPACE_FILE_MAX_CHARS = 16 * 1024 * 1024;
export const MAX_TESTCASE_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_INLINE_TESTCASE_EDIT_BYTES = 1024 * 1024;

const utf8Encoder = new TextEncoder();
const testcaseFileContentSchema = z
  .string()
  .refine(
    (value) => utf8Encoder.encode(value).byteLength <= MAX_TESTCASE_FILE_BYTES,
    "validation_tooLong",
  );

const inlineTestcaseEditContentSchema = z
  .string()
  .refine(
    (value) => utf8Encoder.encode(value).byteLength <= MAX_INLINE_TESTCASE_EDIT_BYTES,
    "validation_tooLong",
  );

export const problemSampleSchema = z.object({
  input: z.string().max(200_000),
  output: z.string().max(200_000),
  explanation: z.string().max(5_000).optional(),
  interactorInput: z.string().max(MAX_RUN_CASE_FIELD_LEN).optional(),
});

export type ProblemSample = z.infer<typeof problemSampleSchema>;

export const MAX_PROBLEM_SAMPLES = 5;

const problemSamplesSchema = z.array(problemSampleSchema).max(MAX_PROBLEM_SAMPLES);

export const workspaceFileVisibilitySchema = z.enum(["editable", "readonly"]);

export type WorkspaceFileVisibility = z.infer<typeof workspaceFileVisibilitySchema>;

export const problemWorkspaceFileSchema = z.object({
  language: languageSchema,
  path: safeRelativePath,
  content: z.string().max(WORKSPACE_FILE_MAX_CHARS),
  visibility: workspaceFileVisibilitySchema,
  description: z.string().max(5_000).default(""),
  orderIndex: z.number().int().nonnegative().default(0),
});

export type ProblemWorkspaceFile = z.infer<typeof problemWorkspaceFileSchema>;

export const problemWorkspaceUpdateSchema = z.object({
  runtime: runtimeSchema.optional(),
  allowedLanguages: z.array(languageSchema).optional(),
  type: problemTypeSchema.optional(),
  files: z.array(problemWorkspaceFileSchema).max(50),
});

export function languageExtension(language: Language): string {
  const map: Record<Language, string> = {
    c: "c",
    cpp: "cpp",
    go: "go",
    java: "java",
    javascript: "js",
    python: "py",
    rust: "rs",
    typescript: "ts",
  };
  return map[language];
}

const ENTRY_FILE_BASENAME = "main";

export function entryFileNameFor(language: Language): string {
  if (language === "java") return "Main.java";
  return `${ENTRY_FILE_BASENAME}.${languageExtension(language)}`;
}

const problemCreateObjectSchema = z.object({
  difficulty: problemDifficultySchema,
  inputFormat: z.string().trim().max(4_000, "validation_tooLong"),
  interactionFormat: z.string().trim().max(8_000, "validation_tooLong"),
  memoryLimitMb: z.coerce.number({ error: "validation_required" }).int().min(16).max(1024),
  outputFormat: z
    .string()
    .trim()
    .min(1, "validation_required")
    .max(4_000, "validation_tooLong"),
  statement: z.string().trim().min(1, "validation_required").max(12_000, "validation_tooLong"),
  type: problemTypeSchema.default("full_source"),
  tags: z
    .array(
      z
        .string()
        .trim()
        .refine(
          (tag) => (problemTags as readonly string[]).includes(tag),
          "validation_invalidTag",
        ),
    )
    .max(20)
    .default([]),
  timeLimitMs: z.coerce
    .number({ error: "validation_required" })
    .int()
    .min(100, "validation_timeLimitMin")
    .max(30_000, "validation_timeLimitMax"),
  title: z.string().trim().min(1, "validation_required").max(120, "validation_tooLong"),
  visibility: problemVisibilitySchema,
  judgeConfig: judgeConfigSchema.optional(),
  status: problemStatusSchema.default("draft"),
  samples: problemSamplesSchema.optional(),
  advancedConfig: advancedConfigSchema.optional(),
  advancedRequiredPaths: requiredPathsSchema.optional(),
  adminMayPublish: z.boolean().default(false),
});

function refineAdvancedConfig(
  data: Pick<
    z.infer<typeof problemCreateObjectSchema>,
    "type" | "advancedConfig" | "advancedRequiredPaths"
  >,
  ctx: z.RefinementCtx,
) {
  const isSpecialEnv = data.type === "special_env";
  const hasAdvancedConfig = data.advancedConfig !== undefined;

  if (isSpecialEnv) {
    if (!hasAdvancedConfig) {
      ctx.addIssue({
        code: "custom",
        path: ["advancedConfig"],
        message: "validation_required",
      });
    }
  } else {
    if (hasAdvancedConfig) {
      ctx.addIssue({
        code: "custom",
        path: ["advancedConfig"],
        message: "validation_onlyAllowedForSpecialEnv",
      });
    }
    if ((data.advancedRequiredPaths ?? []).length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["advancedRequiredPaths"],
        message: "validation_onlyAllowedForSpecialEnv",
      });
    }
  }
}

export const problemCreateSchema = problemCreateObjectSchema.superRefine(refineAdvancedConfig);

export const problemBasicInfoSchema = problemCreateObjectSchema
  .pick({ difficulty: true, samples: true, tags: true })
  .extend({
    title: z.string().trim().max(120, "validation_tooLong"),
    statement: z.string().trim().max(12_000, "validation_tooLong"),
    inputFormat: z.string().trim().max(4_000, "validation_tooLong"),
    outputFormat: z.string().trim().max(4_000, "validation_tooLong"),
    interactionFormat: z.string().trim().max(8_000, "validation_tooLong"),
    timeLimitMs: problemCreateObjectSchema.shape.timeLimitMs.optional(),
    memoryLimitMb: problemCreateObjectSchema.shape.memoryLimitMb.optional(),
    visibility: problemVisibilitySchema.optional(),
    adminMayPublish: z.boolean().optional(),
  });

export const problemUpdateSchema = problemCreateObjectSchema.partial();

const problemTestcaseCaseSchema = z.object({
  output: testcaseFileContentSchema,
  input: testcaseFileContentSchema,
});

export const problemJudgeTestcaseSchema = z.object({
  output: testcaseFileContentSchema.optional(),
  id: z.string().trim().min(1),
  inputFiles: z.record(z.string(), testcaseFileContentSchema).optional(),
  input: testcaseFileContentSchema,
  weight: z.coerce.number().int().min(0).max(100_000),
});

export const problemTestcaseSetCreateSchema = z.object({
  cases: z.array(problemTestcaseCaseSchema).min(1).max(256),
  description: z.string().max(5_000).default(""),
  weight: z.coerce.number().int().min(0).max(100_000).default(1),
});

export const problemBundleSubtasksSchema = z
  .array(
    problemTestcaseSetCreateSchema.pick({ description: true, weight: true }).extend({
      cases: z.array(z.number().int().nonnegative()).min(1),
    }),
  )
  .min(1);

export type ProblemBundleSubtasks = z.infer<typeof problemBundleSubtasksSchema>;

export const testcaseSetUpdateSchema = z.object({
  description: z.string().max(5_000).optional(),
  weight: z.coerce.number().int().min(0).max(100_000).optional(),
});

export const testcaseUpdateSchema = z
  .object({
    output: inlineTestcaseEditContentSchema,
    input: inlineTestcaseEditContentSchema,
  })
  .partial();

export const problemOverviewSchema = z.object({
  acceptanceRate: z.number().min(0).max(1),
  difficulty: problemDifficultySchema,
  displayId: z.number().int().positive().nullable(),
  id: z.string().min(1),
  title: z.string().min(1),
  totalSubmissions: z.number().int().nonnegative(),
});

export type ProblemCreate = z.infer<typeof problemCreateSchema>;
export type ProblemBasicInfo = z.infer<typeof problemBasicInfoSchema>;
export type ProblemUpdate = z.infer<typeof problemUpdateSchema>;
export type ProblemJudgeTestcase = z.infer<typeof problemJudgeTestcaseSchema>;
export type ProblemTestcaseSetCreate = z.infer<typeof problemTestcaseSetCreateSchema>;
export type TestcaseSetUpdate = z.infer<typeof testcaseSetUpdateSchema>;
export type TestcaseUpdate = z.infer<typeof testcaseUpdateSchema>;
export type ProblemOverview = z.infer<typeof problemOverviewSchema>;
