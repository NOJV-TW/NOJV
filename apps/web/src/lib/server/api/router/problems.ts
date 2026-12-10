import type { Language, ProblemType } from "@nojv/core";
import {
  assignmentDomain,
  contestDomain,
  ForbiddenError,
  NotFoundError,
  problemDomain,
  registryDomain,
  ValidationError,
} from "@nojv/application";

import {
  allowedImageRegistries,
  applyAdvancedImageConfig,
} from "#lib/server/advanced-image-config.js";
import { requireApiAuth } from "#lib/server/auth.js";
import { buildScaffoldZip, scaffoldZipFilename } from "#lib/server/advanced-scaffold/index.js";
import { loadAssignmentAccess } from "#lib/server/course-access.js";
import { resolveImageUpload } from "#lib/server/image-upload.js";
import { bundleFileName, readBundleUpload } from "#lib/server/problem-bundle.js";
import { getClientIp } from "#lib/server/shared/client-ip.js";
import { uploadProblemImage } from "#lib/server/storage/problem-image.js";

import { assertCliAllowedForSubmission, assertCliContestAccess } from "../participant-block";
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
  listEditable: p.listEditable.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const items = await problemDomain.listEditableProblems(actor.userId, input.sort);
    return { items, nextCursor: null };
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
      compare: {
        caseSensitive: problem.judgeConfig.compare?.caseSensitive ?? true,
        floatTolerance: problem.judgeConfig.compare?.floatTolerance ?? null,
      },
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
  update: p.update.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { id, ...payload } = input;
    return problemDomain.updateProblemRecord(actor, id, payload);
  }),
  setJudgeConfig: p.setJudgeConfig.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await problemDomain.assertProblemEditAccess(actor, input.id);
    await problemDomain.saveProblemJudgeConfig(actor, input.id, {
      judgeConfig: input.judgeConfig,
      checkerScript: input.checkerScript,
      interactorScript: input.interactorScript,
    });
  }),
  getAdvancedConfig: p.getAdvancedConfig.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { config, requiredPaths, verified } =
      await problemDomain.getAdvancedJudgeConfiguration(actor, input.id);
    const registryCredential = await registryDomain.getRegistryCredentialStatus(actor.userId);
    return {
      config: config
        ? {
            runImageRef: config.run.imageRef,
            gradeImageRef: config.grade.imageRef,
            networkMode: config.network.mode,
            serviceImageRef: config.network.service?.imageRef ?? null,
            maxScore: config.maxScore,
            requiredPaths,
          }
        : null,
      verified,
      allowedRegistries: allowedImageRegistries(),
      registryNamespace: registryCredential?.username ?? null,
    };
  }),
  setAdvancedConfig: p.setAdvancedConfig.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { id, ...body } = input;
    await problemDomain.assertCanCreateAdvancedProblems(actor);
    await problemDomain.assertProblemEditAccess(actor, id);
    const failure = await applyAdvancedImageConfig(actor, id, body);
    if (failure) throw new ValidationError(failure.error);
  }),
  getChecker: p.getChecker.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return problemDomain.getProblemJudgeScript(actor, input.id, "checker");
  }),
  setChecker: p.setChecker.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await problemDomain.setProblemChecker(actor, input.id, input);
  }),
  getInteractor: p.getInteractor.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return problemDomain.getProblemJudgeScript(actor, input.id, "interactor");
  }),
  setInteractor: p.setInteractor.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await problemDomain.setProblemInteractor(actor, input.id, input);
  }),
  getWorkspace: p.getWorkspace.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return { files: await problemDomain.getProblemWorkspaceForEdit(actor, input.id) };
  }),
  setWorkspace: p.setWorkspace.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { id, ...payload } = input;
    await problemDomain.assertProblemEditAccess(actor, id);
    const result = await problemDomain.updateProblemWorkspace(actor, id, payload);
    return { fileCount: result.fileCount };
  }),
  listTestcaseSets: p.listTestcaseSets.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const sets = await problemDomain.getProblemTestcaseSetSummariesForEdit(actor, input.id);
    return { items: sets, nextCursor: null };
  }),
  createTestcaseSet: p.createTestcaseSet.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { id, ...payload } = input;
    const set = await problemDomain.createProblemTestcaseSetRecord(actor, id, payload);
    return {
      headers: { location: `/api/problems/${id}/testcase-sets/${set.id}` },
      body: set,
    };
  }),
  updateTestcaseSet: p.updateTestcaseSet.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { id, setId, ...payload } = input;
    return problemDomain.updateTestcaseSetRecord(actor, id, setId, payload);
  }),
  deleteTestcaseSet: p.deleteTestcaseSet.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await problemDomain.deleteTestcaseSetRecord(actor, input.id, input.setId);
  }),
  getTestcase: p.getTestcase.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return problemDomain.getTestcaseContent(actor, input.id, input.testcaseId);
  }),
  updateTestcase: p.updateTestcase.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { id, testcaseId, ...payload } = input;
    await problemDomain.updateTestcaseRecord(actor, id, testcaseId, payload);
  }),
  deleteTestcase: p.deleteTestcase.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await problemDomain.deleteTestcaseRecord(actor, input.id, input.testcaseId);
  }),
  testcaseArchive: p.testcaseArchive.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { fileName, body } = await problemDomain.exportTestcaseArchive(actor, input.id);
    return {
      headers: {
        "content-disposition": `attachment; filename="${fileName}"`,
        "cache-control": "private, no-store",
      },
      body: new File([await new Response(body).blob()], fileName, { type: "application/zip" }),
    };
  }),
  exportBundle: p.exportBundle.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const stream = await problemDomain.exportBundle(actor, input.id);
    return new File([await new Response(stream).blob()], bundleFileName(input.id), {
      type: "application/zip",
    });
  }),
  importBundle: p.importBundle.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const problemId = input.params.id;
    await problemDomain.assertProblemEditAccess(actor, problemId);
    return problemDomain.importBundle(actor, problemId, await readBundleUpload(input.body));
  }),
  uploadImage: p.uploadImage.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await problemDomain.assertProblemEditAccess(actor, input.id);
    const { buffer, contentType } = await resolveImageUpload(input, context.event.url.hostname);
    const url = await uploadProblemImage(actor, input.id, buffer, contentType);
    return { headers: { location: url }, body: { url } };
  }),
  fork: p.fork.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const fork = await problemDomain.forkProblemRecord(actor, input.id);
    return { headers: { location: `/api/problems/${fork.id}` }, body: { id: fork.id } };
  }),
  judgeProgram: p.judgeProgram.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await assertCliAllowedForSubmission(context.event, actor, input.context);
    return problemDomain.getJudgeProgramSource(
      actor,
      input.id,
      input.context,
      getClientIp(context.event),
    );
  }),
};
