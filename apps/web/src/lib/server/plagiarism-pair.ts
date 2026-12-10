import {
  NotFoundError,
  ValidationError,
  canManageCourse,
  contestDomain,
  plagiarismDomain,
  userDomain,
  ForbiddenError,
} from "@nojv/application";
import type { RequestEvent } from "@sveltejs/kit";

import { getCoursePermissionRole, requireApiAuth } from "#lib/server/auth.js";
import type { PlagiarismPairDiffData } from "#lib/types/plagiarism-pair.js";
import { parsePlagiarismPairs } from "#lib/utils/plagiarism-pairs.js";

const { buildPairKey, findPlagiarismReport, getPlagiarismSourceCode, listFlagsForContext } =
  plagiarismDomain;

export async function assertCanManagePlagiarism(
  event: RequestEvent,
  resolved: Awaited<ReturnType<typeof plagiarismDomain.getPlagiarismTarget>>,
  denialMessage: string,
): Promise<void> {
  const actor = requireApiAuth(event);
  if (resolved.target.type === "contest") {
    if (actor.platformRole === "admin") return;
    const contest = await contestDomain.getContestById(resolved.target.id);
    if (contest?.createdByUserId === actor.userId) return;
    throw new ForbiddenError(denialMessage);
  }
  const role = await getCoursePermissionRole(resolved.courseId, actor);
  if (!role || !canManageCourse(role)) {
    throw new ForbiddenError(denialMessage);
  }
}

interface LoadPlagiarismPairInput {
  pairId: string;
  target: plagiarismDomain.PlagiarismTarget;
  flagContext: plagiarismDomain.PlagiarismContext;
  canFlag: boolean;
}

export async function loadPlagiarismPair(
  input: LoadPlagiarismPairInput,
): Promise<PlagiarismPairDiffData> {
  let pairKey: string;
  try {
    pairKey = decodeURIComponent(input.pairId);
  } catch {
    throw new ValidationError("Invalid pair id.");
  }
  const parts = pairKey.split("|");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    throw new ValidationError("Invalid pair key.");
  }
  const [userAId, userBId, problemId] = parts as [string, string, string];

  const canonicalPairKey = buildPairKey(userAId, userBId, problemId);

  const [report, leftSource, rightSource, flags, leftUser, rightUser] = await Promise.all([
    findPlagiarismReport(input.target),
    getPlagiarismSourceCode(input.target, userAId, problemId),
    getPlagiarismSourceCode(input.target, userBId, problemId),
    listFlagsForContext(input.flagContext, input.target.id),
    userDomain.getUserById(userAId),
    userDomain.getUserById(userBId),
  ]);

  const pair = report
    ? (parsePlagiarismPairs(report.results).find(
        (p) => buildPairKey(p.userId1, p.userId2, p.problemId) === canonicalPairKey,
      ) ?? null)
    : null;

  if (!pair) {
    throw new NotFoundError("Pair not found in this report.");
  }

  const flag = flags.find((f) => f.pairKey === canonicalPairKey) ?? null;

  return {
    pair: {
      similarity: pair.similarity,
      longest: pair.longest,
      overlap: pair.overlap,
      problemId: pair.problemId,
    },
    pairKey: canonicalPairKey,
    canFlag: input.canFlag,
    contextType: input.flagContext,
    contextId: input.target.id,
    left: {
      userId: userAId,
      displayName: leftUser?.name ?? null,
      username: leftUser?.username ?? null,
      submissionId: leftSource?.submissionId ?? null,
      files: leftSource?.files ?? null,
    },
    right: {
      userId: userBId,
      displayName: rightUser?.name ?? null,
      username: rightUser?.username ?? null,
      submissionId: rightSource?.submissionId ?? null,
      files: rightSource?.files ?? null,
    },
    flag: flag
      ? {
          id: flag.id,
          flaggedBy: flag.flaggedBy,
          flaggedAt: flag.flaggedAt.toISOString(),
          note: flag.note,
        }
      : null,
  };
}
