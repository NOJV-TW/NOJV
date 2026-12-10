import { z } from "zod";

import type { GradedContext } from "../shared/graded-context";

const similarityPairSchema = z.object({
  problemId: z.string(),
  userId1: z.string(),
  userId2: z.string(),
  similarity: z.number(),
  longest: z.number().catch(0),
  overlap: z.number().catch(0),
});

export type SimilarityPair = z.infer<typeof similarityPairSchema>;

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
  const pairs = z.object({ pairs: z.array(z.unknown()) }).safeParse(raw);
  if (!pairs.success) return [];
  return pairs.data.pairs.flatMap((pair) => {
    const parsed = similarityPairSchema.safeParse(pair);
    return parsed.success ? [parsed.data] : [];
  });
}
