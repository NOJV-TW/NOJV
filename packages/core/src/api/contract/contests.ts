import { z } from "zod";

import { contestScoringModeSchema, scoreboardModeSchema } from "../../types";
import { cli } from "../base";

const contestRef = z.object({ id: z.string().trim().min(1).max(128) });

export const scoreboardSchema = z.object({
  entries: z.array(
    z.object({
      rank: z.number(),
      userId: z.string(),
      username: z.string(),
      displayName: z.string(),
      totalScore: z.number(),
      totalPenalty: z.number(),
      problems: z.array(
        z.object({
          problemId: z.string(),
          score: z.number(),
          attempts: z.number(),
          firstAcTime: z.number().nullable(),
          isFrozen: z.boolean(),
          isPending: z.boolean(),
        }),
      ),
      isFirstBlood: z.array(z.boolean()),
    }),
  ),
  problems: z.array(
    z.object({ id: z.string(), title: z.string(), ordinal: z.number(), points: z.number() }),
  ),
  scoringMode: contestScoringModeSchema,
  scoreboardMode: scoreboardModeSchema,
  frozenAt: z.string().nullable(),
  isFrozen: z.boolean(),
});

const tags = ["Contests"];

export const contests = {
  scoreboard: cli
    .route({
      method: "GET",
      path: "/contests/{id}/scoreboard",
      tags,
      summary: "Contest scoreboard",
    })
    .input(contestRef)
    .output(scoreboardSchema),
  scoreboardChart: cli
    .route({
      method: "GET",
      path: "/contests/{id}/scoreboard/chart",
      tags,
      summary: "Score over time for the leaders",
    })
    .input(contestRef.extend({ topN: z.coerce.number().int().min(1).max(50).default(10) }))
    .output(
      z.object({
        series: z.array(
          z.object({
            userId: z.string(),
            username: z.string(),
            points: z.array(z.object({ time: z.number(), score: z.number() })),
          }),
        ),
      }),
    ),
};
