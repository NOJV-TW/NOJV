import { z } from "zod";

import { platformRoles } from "../../types";
import { cli } from "../base";

export const meSchema = z.object({
  id: z.string(),
  username: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  platformRole: z.enum(platformRoles),
});

export const me = {
  get: cli
    .route({
      method: "GET",
      path: "/me",
      tags: ["Account"],
      summary: "Who the credential belongs to",
    })
    .output(meSchema),
};
