import { z } from "zod";

const pairSchema = z.object({
  userId1: z.string(),
  userId2: z.string(),
  problemId: z.string(),
  similarity: z.number(),
  longest: z.number().catch(0),
  overlap: z.number().catch(0),
});

export type PlagiarismReportPair = z.infer<typeof pairSchema>;

export function parsePlagiarismPairs(raw: unknown): PlagiarismReportPair[] {
  const pairs = z.object({ pairs: z.array(z.unknown()) }).safeParse(raw);
  if (!pairs.success) return [];
  return pairs.data.pairs.flatMap((pair) => {
    const parsed = pairSchema.safeParse(pair);
    return parsed.success ? [parsed.data] : [];
  });
}
