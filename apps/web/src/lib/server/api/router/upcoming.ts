import { listUpcomingAssessments } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";

import { api } from "../procedure";

export const upcoming = {
  list: api.upcoming.list.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    return { items: await listUpcomingAssessments(actor.userId), nextCursor: null };
  }),
};
