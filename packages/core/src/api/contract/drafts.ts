import { z } from "zod";

import {
  codeDraftSaveSchema,
  codeDraftScopeSchema,
  sourceFilesSchema,
} from "../../schemas/submission";
import { languageSchema } from "../../types";
import { draft, isoDate } from "../base";

const tags = ["Drafts"];

export const drafts = {
  list: draft
    .route({
      method: "GET",
      path: "/drafts",
      tags,
      summary: "Your saved code drafts for one problem in one context",
    })
    .input(codeDraftScopeSchema)
    .output(
      z.object({
        items: z.array(
          z.object({
            language: languageSchema,
            sourceCode: z.string().nullable(),
            sourceFiles: sourceFilesSchema.nullable(),
            updatedAt: isoDate,
          }),
        ),
      }),
    ),
  save: draft
    .route({
      method: "PUT",
      path: "/drafts",
      tags,
      summary: "Save the code draft for one language",
    })
    .input(codeDraftSaveSchema)
    .output(z.object({ updatedAt: isoDate })),
};
