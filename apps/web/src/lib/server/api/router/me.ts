import { requireApiAuth } from "#lib/server/auth.js";

import { api } from "../procedure";

export const me = {
  get: api.me.get.handler(({ context }) => {
    const actor = requireApiAuth(context.event);
    return {
      id: actor.userId,
      username: actor.username,
      name: actor.displayName,
      email: actor.email,
      platformRole: actor.platformRole,
    };
  }),
};
