import type { GradedContext } from "../shared/graded-context";

export interface SimilarityPair {
  problemId: string;
  userId1: string;
  userId2: string;
  similarity: number;
  longest: number;
  overlap: number;
}

export interface PlagiarismResults {
  pairs: SimilarityPair[];
}

export type PlagiarismTarget =
  | { type: "assessment"; id: string }
  | { type: "exam"; id: string }
  | { type: "contest"; id: string };

export function plagiarismTargetFilter(target: PlagiarismTarget) {
  if (target.type === "assessment") return { assessmentId: target.id };
  if (target.type === "exam") return { examId: target.id };
  return { contestId: target.id };
}

export function plagiarismGradedContext(
  type: PlagiarismTarget["type"],
  id: string,
): GradedContext {
  if (type === "assessment") return { type: "assignment", assignmentId: id };
  if (type === "exam") return { type: "exam", examId: id };
  return { type: "contest", contestId: id };
}

export function parseSimilarityPairs(raw: unknown): SimilarityPair[] {
  if (!raw || typeof raw !== "object") return [];
  const pairs = (raw as { pairs?: unknown }).pairs;
  if (!Array.isArray(pairs)) return [];
  return pairs.flatMap((p: unknown): SimilarityPair[] => {
    if (!p || typeof p !== "object") return [];
    const o = p as Record<string, unknown>;
    if (
      typeof o.userId1 !== "string" ||
      typeof o.userId2 !== "string" ||
      typeof o.problemId !== "string" ||
      typeof o.similarity !== "number"
    ) {
      return [];
    }
    return [
      {
        userId1: o.userId1,
        userId2: o.userId2,
        problemId: o.problemId,
        similarity: o.similarity,
        longest: typeof o.longest === "number" ? o.longest : 0,
        overlap: typeof o.overlap === "number" ? o.overlap : 0,
      },
    ];
  });
}
