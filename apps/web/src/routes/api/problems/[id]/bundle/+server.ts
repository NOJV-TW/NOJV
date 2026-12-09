import { problemDomain } from "@nojv/application";

import type { RequestHandler } from "./$types";

import { plainApiRoute } from "#lib/server/api/plain-route.js";
import { requireApiAuth } from "#lib/server/auth.js";
import { readBundleUpload, bundleFileName } from "#lib/server/problem-bundle.js";

export const PUT: RequestHandler = plainApiRoute(async (event) => {
  const actor = requireApiAuth(event);
  const problemId = event.params.id ?? "";
  await problemDomain.assertProblemEditAccess(actor, problemId);
  const bundle = await readBundleUpload(event.request);
  return Response.json(await problemDomain.importBundle(actor, problemId, bundle));
});

export const GET: RequestHandler = plainApiRoute(async (event) => {
  const actor = requireApiAuth(event);
  const problemId = event.params.id ?? "";
  const stream = await problemDomain.exportBundle(actor, problemId);
  return new Response(stream, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${bundleFileName(problemId)}"`,
    },
  });
});
