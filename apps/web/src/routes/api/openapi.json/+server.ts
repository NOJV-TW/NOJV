import type { RequestHandler } from "./$types";

import { buildOpenApiDocument } from "#lib/server/openapi/internal-document.js";

export const GET: RequestHandler = async ({ url }) =>
  Response.json(await buildOpenApiDocument(url.origin));
