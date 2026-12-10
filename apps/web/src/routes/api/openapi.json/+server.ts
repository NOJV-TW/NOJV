import type { RequestHandler } from "./$types";

import { generateContractDocument } from "#lib/server/api/openapi.js";

export const GET: RequestHandler = async ({ url }) =>
  Response.json({ ...(await generateContractDocument()), servers: [{ url: url.origin }] });
