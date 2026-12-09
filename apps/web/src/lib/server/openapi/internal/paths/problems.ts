export const problemsPaths = {
  "/api/problems/{id}/storage-usage": {
    get: {
      tags: ["Problems Management"],
      summary: "Get problem storage usage",
      operationId: "getProblemStorageUsage",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": {
          description: "Problem storage usage",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/StorageUsageResponse" },
            },
          },
        },
        "400": {
          description: "Missing problem id",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
        "403": {
          description: "Access denied",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
      },
    },
  },
  "/api/problems/{id}/images": {
    post: {
      tags: ["Problems Management"],
      summary: "Upload or import a problem image",
      operationId: "uploadProblemImage",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
      requestBody: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              properties: {
                image: {
                  type: "string",
                  format: "binary",
                },
                url: {
                  type: "string",
                  format: "uri",
                  maxLength: 2048,
                  description: "HTTPS URL to copy into the problem's image storage",
                },
              },
              oneOf: [{ required: ["image"] }, { required: ["url"] }],
            },
          },
        },
      },
      responses: {
        "200": {
          description: "Image uploaded",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ProblemImageUploadResponse" },
            },
          },
        },
        "400": {
          description: "Missing, invalid, or oversized image",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
        "403": {
          description: "Access denied",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorResponse" },
            },
          },
        },
      },
    },
  },
} as const;
