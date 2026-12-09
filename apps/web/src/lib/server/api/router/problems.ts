import type { Language, ProblemType } from "@nojv/core";
import {
  assignmentDomain,
  contestDomain,
  ForbiddenError,
  NotFoundError,
  problemDomain,
  ValidationError,
} from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";
import { buildScaffoldZip, scaffoldZipFilename } from "#lib/server/advanced-scaffold/index.js";
import { loadAssignmentAccess } from "#lib/server/course-access.js";

import { assertCliContestAccess } from "../participant-block";
import { api } from "../procedure";

const p = api.problems;

async function assertCanAuthor(actor: ReturnType<typeof requireApiAuth>, advanced: boolean) {
  if (!(await problemDomain.canAuthorProblems(actor))) {
    throw new ForbiddenError("Not authorized to create problems.", {
      code: "authoring_forbidden",
    });
  }
  if (advanced && !(await problemDomain.canCreateAdvancedProblems(actor))) {
    throw new ForbiddenError(
      "Advanced-mode problem authoring requires permission from an administrator.",
      { code: "advanced_authoring_forbidden" },
    );
  }
}

export const problems = {
  list: p.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const page = Math.max(1, Number.parseInt(input.cursor ?? "1", 10) || 1);
    const result = await problemDomain.listProblemCards({
      q: input.q,
      difficulty: input.difficulty,
      tags: input.tags?.split(",").filter(Boolean),
      types: input.types,
      judgeMethods: input.judge,
      status: input.status,
      sort: input.sort,
      page,
      pageSize: input.limit ?? 30,
      userId: actor.userId,
    });
    return {
      items: result.problems,
      nextCursor:
        result.page * result.pageSize < result.totalCount ? String(result.page + 1) : null,
      totalCount: result.totalCount,
      statusCounts: result.statusCounts,
    };
  }),
  get: p.get.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { access, problem } = await problemDomain.getProblemPageDataWithAccess(input.id);
    let allowedLanguages: Language[] = [];
    let contextIncludesProblem = false;
    if (input.assignmentId && input.contestId) {
      throw new ValidationError("Give at most one of assignmentId or contestId.");
    }
    if (input.assignmentId) {
      const { assignment, course, isManager } = await loadAssignmentAccess(
        actor,
        input.assignmentId,
      );
      if (!isManager && course.archived) {
        throw new ForbiddenError("This course is archived.", { code: "course_archived" });
      }
      if (!isManager && new Date() < assignment.opensAt) {
        throw new NotFoundError("Problem not available.");
      }
      if (!(await assignmentDomain.isProblemInAssignment(assignment.id, problem.id))) {
        throw new NotFoundError("Problem not found in this assignment.");
      }
      contextIncludesProblem = isManager || new Date() <= assignment.closesAt;
      allowedLanguages = assignment.allowedLanguages;
    }
    if (input.contestId) {
      const now = new Date();
      const contest = await contestDomain.getContestWorkspaceData(
        input.contestId,
        actor.userId,
        {
          now,
          platformRole: actor.platformRole,
        },
      );
      if (!contest.problems?.some((entry) => entry.id === problem.id)) {
        throw new NotFoundError("Problem not found in this contest.");
      }
      await assertCliContestAccess(context.event, actor, contest.id);
      contextIncludesProblem =
        contest.isManager || (contest.participation !== null && now < new Date(contest.endsAt));
      allowedLanguages = contest.allowedLanguages;
    }
    await problemDomain.assertProblemViewAccess(access, actor, { contextIncludesProblem });
    return {
      ...problem,
      allowedLanguages,
      bookmarked: await problemDomain.isBookmarked(actor.userId, problem.id),
    };
  }),
  create: p.create.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const advanced = input.mode === "advanced";
    await assertCanAuthor(actor, advanced);
    const type: ProblemType = advanced ? "special_env" : "full_source";
    const result = await problemDomain.createProblemRecord(actor, {
      difficulty: "medium",
      inputFormat: "",
      interactionFormat: "",
      memoryLimitMb: 256,
      outputFormat: "",
      statement: "",
      status: "draft",
      tags: [],
      timeLimitMs: 1000,
      title: "Untitled Problem",
      type,
      visibility: "private",
      adminMayPublish: false,
    });
    return {
      headers: { location: `/api/problems/${result.id}` },
      body: { id: result.id, mode: input.mode },
    };
  }),
  delete: p.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await problemDomain.assertProblemEditAccess(actor, input.id);
    const problem = await problemDomain.getProblemRowById(input.id);
    if (!problem) throw new NotFoundError("Problem not found.");
    if (problem.status !== "draft") {
      throw new ForbiddenError("Only draft problems can be deleted.", {
        code: "problem_not_draft",
      });
    }
    await problemDomain.deleteProblemRecord(actor, input.id);
  }),
  bookmark: p.bookmark.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { access } = await problemDomain.getProblemPageDataWithAccess(input.id);
    await problemDomain.assertProblemViewAccess(access, actor, {
      contextIncludesProblem: false,
    });
    return problemDomain.setBookmark(actor.userId, input.id, input.bookmarked);
  }),
  advancedScaffold: p.advancedScaffold.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    await assertCanAuthor(actor, true);
    const zip = await buildScaffoldZip();
    return new File([zip], scaffoldZipFilename(), { type: "application/zip" });
  }),
};
