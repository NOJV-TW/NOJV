import type { RequestHandler } from "./$types";

import { generateContractDocument } from "#lib/server/api/openapi.js";

let contractDocument: ReturnType<typeof generateContractDocument> | undefined;

export const GET: RequestHandler = async ({ url }) => {
  contractDocument ??= generateContractDocument();
  return Response.json(
    { ...(await contractDocument), servers: [{ url: url.origin }] },
    { headers: { "cache-control": "public, max-age=300" } },
  );
};
