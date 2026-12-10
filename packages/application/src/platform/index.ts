import { submissionResultVerdicts } from "@nojv/core";
import { problemRepo, submissionRepo, userRepo } from "@nojv/db";
import { getRedis, keys } from "@nojv/redis";
import { z } from "zod";

import { getOrComputeCached } from "../shared/cached-compute";
import { startOfUtcDay, subUtcDays, utcDayKey } from "../shared/utc-day";

const PLATFORM_OVERVIEW_CACHE_TTL_SECONDS = 300;
const TREND_DAYS = 30;
const HOT_PROBLEMS_LIMIT = 8;

const platformOverviewSchema = z.object({
  totals: z.object({
    users: z.number(),
    publicProblems: z.number(),
    submissions30d: z.number(),
    acRate30d: z.number(),
  }),
  daily: z.array(
    z.object({
      day: z.string(),
      label: z.string(),
      total: z.number(),
      accepted: z.number(),
      activeUsers: z.number(),
    }),
  ),
  byVerdict: z.array(z.object({ status: z.string(), count: z.number() })),
  byLanguage: z.array(z.object({ language: z.string(), count: z.number() })),
  hotProblems: z.array(
    z.object({
      id: z.string(),
      displayId: z.number().nullable(),
      title: z.string(),
      attempts: z.number(),
      accepted: z.number(),
    }),
  ),
});

export type PlatformOverview = z.infer<typeof platformOverviewSchema>;

export async function getPlatformOverview(): Promise<PlatformOverview> {
  return getOrComputeCached({
    redis: getRedis(),
    cacheKey: keys.platformOverview(),
    lockKey: keys.platformOverviewLock(),
    ttlSeconds: PLATFORM_OVERVIEW_CACHE_TTL_SECONDS,
    schema: platformOverviewSchema,
    compute: computePlatformOverview,
  });
}

async function computePlatformOverview(): Promise<PlatformOverview> {
  const today = startOfUtcDay(new Date());
  const from = subUtcDays(today, TREND_DAYS - 1);

  const [users, publicProblems, rows] = await Promise.all([
    userRepo.countAll(),
    problemRepo.countPublic(),
    submissionRepo.findForPlatformStats(from),
  ]);

  const dailyMap = new Map<string, { total: number; accepted: number; users: Set<string> }>();
  for (let i = 0; i < TREND_DAYS; i++) {
    const day = utcDayKey(subUtcDays(today, TREND_DAYS - 1 - i));
    dailyMap.set(day, { total: 0, accepted: 0, users: new Set() });
  }

  const verdictCounts = new Map<string, number>();
  const languageCounts = new Map<string, number>();
  const problemCounts = new Map<string, { attempts: number; accepted: number }>();

  for (const row of rows) {
    if (!(submissionResultVerdicts as readonly string[]).includes(row.status)) continue;
    const isAc = row.status === "accepted";
    const bucket = dailyMap.get(utcDayKey(row.createdAt));
    if (bucket) {
      bucket.total += 1;
      if (isAc) bucket.accepted += 1;
      bucket.users.add(row.userId);
    }
    verdictCounts.set(row.status, (verdictCounts.get(row.status) ?? 0) + 1);
    languageCounts.set(row.language, (languageCounts.get(row.language) ?? 0) + 1);
    const problemBucket = problemCounts.get(row.problemId) ?? { attempts: 0, accepted: 0 };
    problemBucket.attempts += 1;
    if (isAc) problemBucket.accepted += 1;
    problemCounts.set(row.problemId, problemBucket);
  }

  const submissions30d = rows.length;
  const accepted30d = verdictCounts.get("accepted") ?? 0;
  const acRate30d = submissions30d > 0 ? Math.round((accepted30d / submissions30d) * 100) : 0;

  const problemIds = [...problemCounts.keys()];
  const publicRows =
    problemIds.length > 0 ? await problemRepo.findPublicMiniByIds(problemIds) : [];
  const hotProblems = publicRows
    .map((problem) => {
      const counts = problemCounts.get(problem.id) ?? { attempts: 0, accepted: 0 };
      return {
        id: problem.id,
        displayId: problem.displayId,
        title: problem.title,
        attempts: counts.attempts,
        accepted: counts.accepted,
      };
    })
    .sort((a, b) => b.attempts - a.attempts || a.title.localeCompare(b.title))
    .slice(0, HOT_PROBLEMS_LIMIT);

  return {
    totals: { users, publicProblems, submissions30d, acRate30d },
    daily: [...dailyMap.entries()].map(([day, value]) => ({
      day,
      label: day.slice(5),
      total: value.total,
      accepted: value.accepted,
      activeUsers: value.users.size,
    })),
    byVerdict: [...verdictCounts.entries()]
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
    byLanguage: [...languageCounts.entries()]
      .map(([language, count]) => ({ language, count }))
      .sort((a, b) => b.count - a.count || a.language.localeCompare(b.language)),
    hotProblems,
  };
}
