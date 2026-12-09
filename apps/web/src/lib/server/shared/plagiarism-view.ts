import { plagiarismDomain } from "@nojv/application";

interface PlagiarismReportLike<S extends string> {
  status: S;
  reportUrl: string | null;
  triggeredAt: Date | null;
  completedAt: Date | null;
  results: unknown;
}

export function serializePlagiarismReport<S extends string>(
  report: PlagiarismReportLike<S> | null,
) {
  return report
    ? {
        status: report.status,
        reportUrl: report.reportUrl,
        triggeredAt: report.triggeredAt?.toISOString() ?? null,
        completedAt: report.completedAt?.toISOString() ?? null,
        pairs: plagiarismDomain
          .parseSimilarityPairs(report.results)
          .map((pair) => ({
            pairKey: plagiarismDomain.buildPairKey(pair.userId1, pair.userId2, pair.problemId),
            ...pair,
          }))
          .sort((a, b) => b.similarity - a.similarity),
      }
    : null;
}

interface PlagiarismFlagLike {
  id: string;
  pairKey: string;
  flaggedBy: string;
  flaggedAt: Date;
  note: string | null;
}

export function serializePlagiarismFlags(flags: readonly PlagiarismFlagLike[]) {
  return flags.map((flag) => ({
    id: flag.id,
    pairKey: flag.pairKey,
    flaggedBy: flag.flaggedBy,
    flaggedAt: flag.flaggedAt.toISOString(),
    note: flag.note,
  }));
}
