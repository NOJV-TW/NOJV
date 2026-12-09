import { z } from "zod";

import { cli } from "../base";

const tags = ["Problems"];

export const problems = {
  advancedScaffold: cli
    .route({
      method: "GET",
      path: "/problems/advanced-scaffold",
      tags,
      summary: "Starter bundle for an advanced problem",
    })
    .output(z.file()),
};
