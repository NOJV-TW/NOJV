import { generateContractDocument } from "../api/openapi";
import { baseOpenApiDocument } from "./base-document";
import { accountPaths } from "./internal/paths/account";
import { clarificationsPaths } from "./internal/paths/clarifications";
import { postsPaths } from "./internal/paths/posts";
import { eventsPaths } from "./internal/paths/events";
import { examsPaths } from "./internal/paths/exams";
import { gradingPaths } from "./internal/paths/grading";
import { plagiarismPaths } from "./internal/paths/plagiarism";
import { problemsPaths } from "./internal/paths/problems";
import { rejudgePaths } from "./internal/paths/rejudge";
import { systemPaths } from "./internal/paths/system";
import { uploadsPaths } from "./internal/paths/uploads";
import { withInternalAuthMetadata } from "./internal/auth-metadata";
import { internalSchemas } from "./internal/schemas";

import { submissionExportPaths } from "./internal/paths/submission-export";

const internalPaths = withInternalAuthMetadata({
  ...systemPaths,
  ...submissionExportPaths,
  ...accountPaths,
  ...clarificationsPaths,
  ...postsPaths,
  ...plagiarismPaths,
  ...examsPaths,
  ...gradingPaths,
  ...uploadsPaths,
  ...eventsPaths,
  ...problemsPaths,
  ...rejudgePaths,
});

export async function buildOpenApiDocument(origin: string) {
  const generated = await generateContractDocument();
  const contractPaths = generated.paths ?? {};
  const legacyPaths = Object.fromEntries(
    Object.entries({ ...baseOpenApiDocument.paths, ...internalOpenApiDocument.paths }).filter(
      ([path]) => !(path in contractPaths),
    ),
  );
  return {
    ...internalOpenApiDocument,
    servers: [{ url: origin }],
    paths: { ...legacyPaths, ...contractPaths },
    components: {
      ...internalOpenApiDocument.components,
      schemas: {
        ...internalOpenApiDocument.components.schemas,
        ...((generated.components as { schemas?: object } | undefined)?.schemas ?? {}),
      },
    },
  };
}

export const internalOpenApiDocument = {
  ...baseOpenApiDocument,
  info: {
    ...baseOpenApiDocument.info,
    title: "NOJV API",
    summary: "Reference for every NOJV API operation",
    description:
      "The NOJV HTTP API serves the web app, the nojv CLI and its SDK. It is not a public API: operations may change between releases. Use the nojv npm package (CLI or createClient) instead of calling it directly. Operations marked x-cli-credential accept a CLI credential; the rest need a browser session.",
  },
  tags: [
    { name: "System", description: "Health, documentation, and operational metadata." },
    { name: "Account", description: "User account settings APIs." },
    {
      name: "Problems Management",
      description: "Problem authoring and asset management APIs.",
    },
    {
      name: "Submissions",
      description: "Submission creation, status, source, and live update APIs.",
    },
    { name: "Rejudge", description: "Single-submission and batch rejudge APIs." },
    { name: "Contests", description: "Contest scoreboard and chart APIs." },
    {
      name: "Exams / Proctoring",
      description: "Exam session, heartbeat, and IP violation APIs.",
    },
    {
      name: "Clarifications",
      description: "Clarification board APIs for contests, exams, and assignments.",
    },
    { name: "Notifications", description: "Notification center APIs." },
    {
      name: "Posts",
      description: "Editorial/discussion post, comment, report, and vote APIs.",
    },
    { name: "Plagiarism", description: "Plagiarism report and flag APIs." },
    { name: "Grading", description: "Score override and grading feedback APIs." },
    { name: "Uploads", description: "Shared upload APIs." },
    { name: "Events", description: "Server-sent event APIs." },
  ],
  paths: {
    ...baseOpenApiDocument.paths,
    ...internalPaths,
  },
  components: {
    ...baseOpenApiDocument.components,
    schemas: {
      ...baseOpenApiDocument.components.schemas,
      ...internalSchemas,
    },
  },
} as const;
