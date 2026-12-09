import { contestDomain, ForbiddenError } from "@nojv/application";

import { requireApiAuth, type ActorContext } from "#lib/server/auth.js";

import { api } from "../procedure";

const c = api.contests;

async function loadContest(actor: ActorContext, contestId: string) {
  const contest = await contestDomain.getContestDetail(contestId, {
    userId: actor.userId,
    platformRole: actor.platformRole,
    now: new Date(),
  });
  const registration = await contestDomain.findViewerContestParticipation(
    actor.userId,
    contest.id,
  );
  return {
    ...contest,
    inviteCode: contest.isManager ? contest.inviteCode : null,
    registration,
  };
}

async function loadStartedContest(actor: ActorContext, contestId: string) {
  const contest = await loadContest(actor, contestId);
  if (!contest.isManager && Date.now() < new Date(contest.startsAt).getTime()) {
    throw new ForbiddenError("The contest has not started yet.", { code: "window_not_open" });
  }
  return contest;
}

export const contests = {
  list: c.list.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    const { managed, participable } = await contestDomain.listContestsForUser(actor.userId);
    const items = [
      ...managed.map((row) => ({ ...row, isManager: true })),
      ...participable.map((row) => ({
        ...row,
        visibility: "published" as const,
        isManager: false,
      })),
    ].sort((a, b) => b.startsAt.localeCompare(a.startsAt));
    return { items, nextCursor: null };
  }),
  get: c.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return loadContest(actor, input.id);
  }),
  create: c.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { draft, ...payload } = input;
    const created = await contestDomain.createContestRecord(actor, payload, { draft });
    return {
      headers: { location: `/api/contests/${created.id}` },
      body: await loadContest(actor, created.id),
    };
  }),
  update: c.update.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { id, visibility, ...payload } = input;
    await contestDomain.updateContestRecord(actor, id, payload);
    if (visibility === "published") await contestDomain.publishContest(actor, id);
    return loadContest(actor, id);
  }),
  delete: c.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await contestDomain.deleteContestDraft(actor, input.id);
  }),
  register: c.register.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return contestDomain.joinContest(actor, input.id, input.inviteCode);
  }),
  unregister: c.unregister.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await contestDomain.withdrawContestRegistration(actor, input.id);
  }),
  upsolve: c.upsolve.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const contest = await loadContest(actor, input.id);
    return contestDomain.getUpsolveView(contest.id, actor.userId);
  }),
  scoreboard: c.scoreboard.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const contest = await loadStartedContest(actor, input.id);
    return contestDomain.getScoreboard(contest.id, { canSeeLive: contest.isManager });
  }),
  scoreboardChart: c.scoreboardChart.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const contest = await loadStartedContest(actor, input.id);
    return contestDomain.getScoreboardChart(contest.id, input.topN, {
      canSeeLive: contest.isManager,
    });
  }),
};
