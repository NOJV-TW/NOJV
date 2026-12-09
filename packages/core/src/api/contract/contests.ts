import { z } from "zod";

import { contestCreateSchema, contestUpdateSchema } from "../../schemas/contest";
import { contestScoringModeSchema, languageSchema, scoreboardModeSchema } from "../../types";
import { cli, idParam, isoDate, page } from "../base";

const contestRef = z.object({ id: z.string().trim().min(1).max(128) });
const visibility = z.enum(["draft", "published"]);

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

export const contestListItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  organizer: z.string(),
  startsAt: isoDate,
  endsAt: isoDate,
  scoringMode: contestScoringModeSchema,
  scoreboardMode: scoreboardModeSchema,
  allowedLanguages: z.array(languageSchema),
  problemCount: z.number(),
  participantCount: z.number(),
  totalPoints: z.number(),
  score: z.number().nullable(),
  visibility,
  isManager: z.boolean(),
});

export const contestProblemSchema = z.object({
  id: z.string(),
  ordinal: z.number(),
  points: z.number(),
  title: z.string(),
});

const registrationSchema = z.object({
  status: z.enum(["registered", "active", "submitted", "disqualified"]),
});

export const contestSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  startsAt: isoDate,
  endsAt: isoDate,
  frozenAt: isoDate.nullable(),
  scoringMode: contestScoringModeSchema,
  scoreboardMode: scoreboardModeSchema,
  allowedLanguages: z.array(languageSchema),
  submitCooldownSec: z.number(),
  penaltyMinutesPerWrong: z.number(),
  participantCount: z.number(),
  visibility,
  isManager: z.boolean(),
  inviteCode: z.string().nullable(),
  problemsHidden: z.boolean(),
  problems: z.array(contestProblemSchema).nullable(),
  registration: registrationSchema.nullable(),
});

export const upsolveSchema = z.object({
  contestId: z.string(),
  title: z.string(),
  endsAt: isoDate,
  problems: z.array(
    z.object({
      problemId: z.string(),
      letter: z.string(),
      ordinal: z.number(),
      points: z.number(),
      title: z.string(),
      status: z.enum(["solved", "attempted", "untouched"]),
    }),
  ),
});

const tags = ["Contests"];

export const contests = {
  list: cli
    .route({
      method: "GET",
      path: "/contests",
      tags,
      summary: "Contests the user can join, has joined or manages",
    })
    .output(page(contestListItemSchema)),
  get: cli
    .route({ method: "GET", path: "/contests/{id}", tags, summary: "Contest detail" })
    .input(contestRef)
    .output(contestSchema),
  create: cli
    .route({
      method: "POST",
      path: "/contests",
      tags,
      summary: "Create a contest, published or as a draft",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(contestCreateSchema.safeExtend({ draft: z.boolean().default(false) }))
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: contestSchema,
      }),
    ),
  update: cli
    .route({
      method: "PATCH",
      path: "/contests/{id}",
      tags,
      summary: "Edit a contest's settings, problems and scoreboard freeze, or publish a draft",
    })
    .input(
      contestUpdateSchema.safeExtend({
        ...contestRef.shape,
        visibility: z.literal("published").optional(),
      }),
    )
    .output(contestSchema),
  delete: cli
    .route({
      method: "DELETE",
      path: "/contests/{id}",
      tags,
      summary: "Delete a draft contest",
      successStatus: 204,
    })
    .input(idParam),
  register: cli
    .route({
      method: "PUT",
      path: "/contests/{id}/registration",
      tags,
      summary: "Register for a contest; a private contest needs its invite code",
    })
    .input(contestRef.extend({ inviteCode: z.string().trim().min(1).max(32).optional() }))
    .output(registrationSchema.extend({ contestId: z.string() })),
  unregister: cli
    .route({
      method: "DELETE",
      path: "/contests/{id}/registration",
      tags,
      summary: "Withdraw a registration before the contest starts",
      successStatus: 204,
    })
    .input(contestRef),
  upsolve: cli
    .route({
      method: "GET",
      path: "/contests/{id}/upsolve",
      tags,
      summary: "Your solve status on each problem of an ended contest",
    })
    .input(contestRef)
    .output(upsolveSchema),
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
