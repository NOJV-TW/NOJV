import {
  NotFoundError,
  ValidationError,
  plagiarismDomain,
  userDomain,
} from "@nojv/application";
import type { RequestEvent } from "@sveltejs/kit";

import { requireApiAuth } from "#lib/server/auth.js";
import type { PlagiarismPairDiffData } from "#lib/types/plagiarism-pair.js";

const {
  buildPairKey,
  findPlagiarismReport,
  getPlagiarismSourceCode,
  listFlagsForContext,
  parseSimilarityPairs,
} = plagiarismDomain;

export async function assertCanManagePlagiarism(
  event: RequestEvent,
  resolved: Awaited<ReturnType<typeof plagiarismDomain.getPlagiarismTarget>>,
  denialMessage: string,
): Promise<void> {
  await plagiarismDomain.assertCanManagePlagiarismTarget(
    requireApiAuth(event),
    resolved.target,
    denialMessage,
  );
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
    ? (parseSimilarityPairs(report.results).find(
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
