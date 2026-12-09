import { problemDomain, ForbiddenError } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";
import { buildScaffoldZip, scaffoldZipFilename } from "#lib/server/advanced-scaffold/index.js";

import { api } from "../procedure";

export const problems = {
  advancedScaffold: api.problems.advancedScaffold.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    if (!(await problemDomain.canCreateAdvancedProblems(actor))) {
      throw new ForbiddenError(
        "Advanced-mode problem authoring requires permission from an administrator.",
        { code: "advanced_authoring_forbidden" },
      );
    }
    const zip = await buildScaffoldZip();
    return new File([zip], scaffoldZipFilename(), { type: "application/zip" });
  }),
};
