import { contestDomain } from "@nojv/application";

import { getActorContext } from "#lib/server/auth.js";

import { api } from "../procedure";

export const contests = {
  scoreboard: api.contests.scoreboard.handler(async ({ context, input }) => {
    const actor = getActorContext(context.event);
    const canSeeLive = await contestDomain.canViewLiveContestScoreboard(input.id, actor);
    return contestDomain.getScoreboard(input.id, { canSeeLive });
  }),
  scoreboardChart: api.contests.scoreboardChart.handler(async ({ context, input }) => {
    const actor = getActorContext(context.event);
    const canSeeLive = await contestDomain.canViewLiveContestScoreboard(input.id, actor);
    return contestDomain.getScoreboardChart(input.id, input.topN, { canSeeLive });
  }),
};
