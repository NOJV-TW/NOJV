import {
  apiErrorSchema,
  languageSchema,
  runCaseSchema,
  submissionDispatchResponseSchema,
  submissionDraftSchema,
  submissionOperationSchema,
  submissionOperationStatusSchema,
  submissionResultSchema,
} from "@nojv/core";

import { zodToOpenApiSchema } from "./zod-schema";

export const baseOpenApiDocument = {
  openapi: "3.1.0",
  info: {
    version: "0.1.0",
    contact: {
      name: "NOJV Maintainers",
    },
  },
  paths: {
    "/api/livez": {
      get: {
        tags: ["System"],
        summary: "Check process liveness",
        operationId: "getLiveness",
        responses: {
          "200": {
            description: "The web process is alive",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/LivenessResponse",
                },
                example: { alive: true },
              },
            },
          },
        },
      },
    },
    "/api/readyz": {
      get: {
        tags: ["System"],
        summary: "Check traffic readiness",
        operationId: "getReadiness",
        responses: {
          "200": {
            description: "The web process and its critical dependencies are ready",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/ReadinessResponse",
                },
                example: { ready: true },
              },
            },
          },
          "503": {
            description: "A web-critical dependency is unavailable",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/ReadinessResponse",
                },
                example: { ready: false },
              },
            },
          },
        },
      },
    },
    "/api/release": {
      get: {
        tags: ["System"],
        summary: "Get the deployed release identity",
        operationId: "getReleaseIdentity",
        responses: {
          "200": {
            description: "The version and source commit currently serving requests",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/ReleaseIdentityResponse",
                },
                example: { version: "v1.2.3", sourceSha: "0123456789abcdef..." },
              },
            },
          },
        },
      },
    },
    "/api/openapi.json": {
      get: {
        tags: ["System"],
        summary: "Get the OpenAPI document",
        operationId: "getOpenApiDocument",
        responses: {
          "200": {
            description: "OpenAPI document for every NOJV API operation",
            content: { "application/json": { schema: { type: "object" } } },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      CliCredential: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "nojv CLI credential",
      },
    },
    schemas: {
      LivenessResponse: {
        type: "object",
        properties: {
          alive: {
            type: "boolean",
            description: "Always true when the web process can serve HTTP requests.",
          },
        },
        required: ["alive"],
      },
      ReadinessResponse: {
        type: "object",
        properties: {
          ready: {
            type: "boolean",
            description:
              "True when PostgreSQL and Redis are reachable. Temporal is observed separately by the admin health endpoint and is not on this probe's critical path.",
          },
        },
        required: ["ready"],
      },
      ReleaseIdentityResponse: {
        type: "object",
        properties: {
          version: {
            type: "string",
            description: "The immutable release tag serving the web process.",
          },
          sourceSha: {
            type: "string",
            description: "The lowercase source commit SHA used to build the release.",
          },
        },
        required: ["version", "sourceSha"],
      },
      SupportedLanguage: zodToOpenApiSchema(languageSchema),
      RunCase: zodToOpenApiSchema(runCaseSchema),
      SourceFile: {
        type: "object",
        properties: {
          path: {
            type: "string",
            minLength: 1,
            maxLength: 300,
            description: "Workspace-relative file path. NUL bytes are not allowed.",
          },
          content: {
            type: "string",
            maxLength: 500000,
          },
        },
        required: ["path", "content"],
      },
      SubmissionDraft: zodToOpenApiSchema(submissionDraftSchema),
      CreateSubmissionResponse: zodToOpenApiSchema(submissionDispatchResponseSchema),
      SubmissionStatus: {
        ...zodToOpenApiSchema(submissionOperationStatusSchema),
        description: "Submission operation status.",
      },
      SubmissionVerdict: {
        type: "string",
        description: "Final judge verdict for a completed submission.",
      },
      SubmissionResult: zodToOpenApiSchema(submissionResultSchema),
      SubmissionOperationResponse: zodToOpenApiSchema(submissionOperationSchema),
      SubmissionListItem: {
        type: "object",
        properties: {
          id: { type: "string" },
          createdAt: { type: "string", format: "date-time" },
          language: { $ref: "#/components/schemas/SupportedLanguage" },
          problemId: { type: "string" },
          problemTitle: { type: "string" },
          runtimeMs: { oneOf: [{ type: "integer" }, { type: "null" }] },
          memoryKb: { oneOf: [{ type: "integer" }, { type: "null" }] },
          score: { type: "integer" },
          totalScore: { type: "integer" },
          status: { $ref: "#/components/schemas/SubmissionStatus" },
          context: {
            type: "string",
            description: "Submission context kind (e.g. practice, assignment, exam, contest).",
          },
        },
        required: [
          "id",
          "createdAt",
          "language",
          "problemId",
          "problemTitle",
          "runtimeMs",
          "memoryKb",
          "score",
          "totalScore",
          "status",
          "context",
        ],
      },
      SubmissionListResponse: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              $ref: "#/components/schemas/SubmissionListItem",
            },
          },
          nextCursor: {
            oneOf: [{ type: "string" }, { type: "null" }],
          },
        },
        required: ["items", "nextCursor"],
      },
      SubmissionSourceFile: {
        type: "object",
        properties: {
          path: {
            type: "string",
          },
          content: {
            type: "string",
          },
        },
        required: ["path", "content"],
      },
      SubmissionSourceResponse: {
        type: "object",
        properties: {
          files: {
            type: "array",
            items: {
              $ref: "#/components/schemas/SubmissionSourceFile",
            },
          },
          language: {
            $ref: "#/components/schemas/SupportedLanguage",
          },
        },
        required: ["files", "language"],
      },
      ErrorResponse: zodToOpenApiSchema(apiErrorSchema),
      SubmissionRejectionResponse: {
        type: "object",
        properties: {
          message: { type: "string" },
          code: {
            type: "string",
            enum: [
              "submit_cooldown",
              "daily_limit",
              "window_closed",
              "window_not_open",
              "session_required",
              "ip_blocked",
              "language_not_allowed",
              "submit_rejected",
            ],
            description: "Present when the submission itself was rejected.",
          },
          retryAfterSec: {
            type: "integer",
            minimum: 1,
            description: "Seconds until the cooldown ends; present with submit_cooldown.",
          },
        },
        required: ["message"],
      },
      ValidationErrorResponse: {
        type: "object",
        properties: {
          message: {
            type: "string",
          },
          issues: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: true,
            },
          },
        },
        required: ["message", "issues"],
      },
    },
  },
} as const;
