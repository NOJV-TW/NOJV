import { codeDraftDomain } from "@nojv/application";
import type { sourceFilesSchema } from "@nojv/core";
import type { z } from "zod";

import { requireApiAuth } from "#lib/server/auth.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";

import { api } from "../procedure";

type SourceFiles = z.infer<typeof sourceFilesSchema>;

const d = api.drafts;

export const drafts = {
  list: d.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const rows = await codeDraftDomain.listCodeDrafts(actor, input, getClientIp(context.event));
    return {
      items: rows.map((row) => ({
        ...row,
        sourceFiles: row.sourceFiles as SourceFiles | null,
      })),
    };
  }),
  save: d.save.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return codeDraftDomain.saveCodeDraft(actor, input, getClientIp(context.event));
  }),
};
