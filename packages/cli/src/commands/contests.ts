import {
  arg,
  int,
  languages,
  nothingToChange,
  oneOf,
  problemSpecs,
  required,
  str,
  time,
} from "../lib/args";
import type { NojvClient } from "../lib/client";
import { confirm, type Command, type Values } from "../lib/command";
import { UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { letter, resolveProblemRef } from "../lib/problem-ref";

const SCORING = ["problem_count", "weighted_count", "point_sum"] as const;
const BOARD = ["live", "frozen", "hidden"] as const;

type ContestView = Awaited<ReturnType<NojvClient["contests"]["get"]>>;
type Scoring = ContestView["scoringMode"];

async function contestProblems(
  client: NojvClient,
  values: Values,
  currentScoring: () => Promise<Scoring>,
) {
  const specs = problemSpecs(values, 1);
  if (!specs) return undefined;
  if (specs.some((spec) => spec.points !== undefined)) {
    const scoring = oneOf(values, "scoring", SCORING) ?? (await currentScoring());
    if (scoring !== "weighted_count") {
      throw new UsageError(
        `Problem points apply only with --scoring weighted_count; this contest scores by ${scoring}. Drop the :<points> or pass --scoring weighted_count.`,
      );
    }
  }
  return Promise.all(
    specs.map(async ({ ref, points }) => {
      const { problemId } = await resolveProblemRef(client, ref);
      return points === undefined ? { problemId } : { problemId, points };
    }),
  );
}

async function storedScoring(client: NojvClient, id: string): Promise<Scoring> {
  return (await client.contests.get({ id })).scoringMode;
}

function phase(contest: { visibility: string; startsAt: string; endsAt: string }): string {
  if (contest.visibility === "draft") return "draft";
  const now = Date.now();
  if (now < Date.parse(contest.startsAt)) return "upcoming";
  if (now < Date.parse(contest.endsAt)) return "running";
  return "ended";
}

const problemOption = {
  problem: {
    type: "string",
    multiple: true,
    description:
      "A problem in contest order; :<points> only with --scoring weighted_count (default 100)",
  },
} as const;

const settingOptions = {
  title: { type: "string", description: "Contest title" },
  summary: { type: "string", description: "Description shown on the contest page" },
  starts: { type: "string", description: "Start time" },
  ends: { type: "string", description: "End time; a date alone means 23:59 that day" },
  languages: {
    type: "string",
    description: "Allowed languages, comma-separated (default all)",
  },
  scoring: {
    type: "string",
    description: "Ranking: problem_count, weighted_count or point_sum",
  },
  scoreboard: { type: "string", description: "Scoreboard: live, frozen or hidden" },
  "freeze-at": { type: "string", description: "When the scoreboard freezes" },
  cooldown: { type: "string", description: "Seconds between submissions, 0-3600" },
  penalty: { type: "string", description: "Penalty minutes per wrong submission, 0-1440" },
} as const;

const problemUsage = "--problem <problem>[:<points>]";
const optionalUsage =
  "[--languages <lang,...>] [--scoring problem_count|weighted_count|point_sum] [--scoreboard live|frozen|hidden] [--freeze-at <time>] [--cooldown <sec>] [--penalty <min>]";
const settingsUsage = `[--title <title>] [--summary <text>] [--starts <time>] [--ends <time>] ${optionalUsage}`;

function settings(values: Values) {
  return {
    title: str(values, "title"),
    summary: str(values, "summary"),
    startsAt: time(values, "starts"),
    endsAt: time(values, "ends", { endOfDay: true }),
    allowedLanguages: languages(values),
    scoringMode: oneOf(values, "scoring", SCORING),
    scoreboardMode: oneOf(values, "scoreboard", BOARD),
    frozenAt: time(values, "freeze-at"),
    submitCooldownSec: int(values, "cooldown", { min: 0, max: 3600 }),
    penaltyMinutesPerWrong: int(values, "penalty", { min: 0, max: 1440 }),
  };
}

function describe(contest: ContestView): string {
  const lines = [
    `${contest.title} (${contest.id}), ${phase(contest)}`,
    `${localTime(contest.startsAt)} → ${localTime(contest.endsAt)}`,
    `Scoring ${contest.scoringMode}, scoreboard ${contest.scoreboardMode}${contest.frozenAt ? ` (freezes ${localTime(contest.frozenAt)})` : ""}`,
    `Languages: ${contest.allowedLanguages.join(", ") || "-"}`,
    `Participants: ${String(contest.participantCount)}`,
  ];
  if (contest.isManager) {
    lines.push(
      `You manage this contest.${contest.inviteCode ? ` Invite code ${contest.inviteCode}.` : ""}`,
    );
  }
  if (contest.registration) lines.push(`You are ${contest.registration.status}.`);
  lines.push("", contest.summary, "");
  lines.push(
    contest.problems
      ? table(
          contest.problems.map((p) => ({ ...p, letter: letter(p.ordinal) })),
          ["letter", "id", "title", "points"],
        )
      : "Problems are hidden until the contest starts.",
  );
  return lines.join("\n");
}

export const contestCommands: Command[] = [
  {
    path: ["contests", "list"],
    summary: "Contests you can join, have joined or manage",
    async run(ctx) {
      const result = await (await ctx.client()).contests.list();
      ctx.out(
        table(
          result.items.map((c) => ({
            ...c,
            status: phase(c),
            starts: localTime(c.startsAt),
            ends: localTime(c.endsAt),
            role: c.isManager ? "manager" : "",
          })),
          ["id", "title", "status", "starts", "ends", "score", "role"],
        ),
      );
      return result;
    },
  },
  {
    path: ["contests", "show"],
    summary: "Contest detail, problems and your registration",
    usage: "<contestId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const contest = await (
        await ctx.client()
      ).contests.get({
        id: arg(positionals, 0, "contestId"),
      });
      ctx.out(describe(contest));
      return contest;
    },
  },
  {
    path: ["contests", "register"],
    summary: "Register for a contest; a private contest needs --code",
    usage: "<contestId> [--code <code>]",
    positionals: 1,
    options: { code: { type: "string", description: "Invite code of a private contest" } },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "contestId");
      const code = str(values, "code");
      const result = await (
        await ctx.client()
      ).contests.register({
        id,
        ...(code ? { inviteCode: code } : {}),
      });
      ctx.out(`Registered for ${id} (${result.status}).`);
      return result;
    },
  },
  {
    path: ["contests", "unregister"],
    summary: "Withdraw your registration before the contest starts",
    usage: "<contestId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "contestId");
      await (await ctx.client()).contests.unregister({ id });
      ctx.out(`Not registered for ${id}.`);
      return { contestId: id, registered: false };
    },
  },
  {
    path: ["contests", "scoreboard"],
    summary: "Contest scoreboard (live for organisers, frozen view for others)",
    usage: "<contestId> [--top <n>]",
    positionals: 1,
    options: { top: { type: "string", description: "Show only the first n rows" } },
    async run(ctx, values, positionals) {
      const top = int(values, "top", { min: 1 });
      const board = await (
        await ctx.client()
      ).contests.scoreboard({
        id: arg(positionals, 0, "contestId"),
      });
      const entries = top === undefined ? board.entries : board.entries.slice(0, top);
      const letters = board.problems.map((p) => letter(p.ordinal));
      ctx.out(
        table(
          entries.map((e) => ({
            rank: e.rank,
            user: e.username,
            score: e.totalScore,
            penalty: e.totalPenalty,
            ...Object.fromEntries(
              e.problems.map((p, i) => [
                letters[i] ?? p.problemId,
                p.isPending
                  ? "?"
                  : p.attempts === 0
                    ? ""
                    : `${String(p.score)}/${String(p.attempts)}`,
              ]),
            ),
          })),
          ["rank", "user", "score", "penalty", ...letters],
        ),
      );
      if (board.isFrozen) ctx.info(`Frozen since ${localTime(board.frozenAt)}.`);
      return { ...board, entries };
    },
  },
  {
    path: ["contests", "problems"],
    summary:
      "List a contest's problems, with your status after it ends; --problem replaces them",
    usage: `<contestId> [${problemUsage}]...`,
    positionals: 1,
    options: problemOption,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "contestId");
      const client = await ctx.client();
      const replacement = await contestProblems(client, values, () =>
        storedScoring(client, id),
      );
      const contest = replacement
        ? await client.contests.update({ id, problems: replacement })
        : await client.contests.get({ id });
      if (!contest.problems) {
        ctx.out("Problems are hidden until the contest starts.");
        return { contestId: id, problems: null };
      }
      const ended = Date.now() >= Date.parse(contest.endsAt);
      const status = ended
        ? new Map(
            (await client.contests.upsolve({ id })).problems.map((p) => [
              p.problemId,
              p.status,
            ]),
          )
        : new Map<string, string>();
      const problems = contest.problems.map((p) => ({
        ...p,
        letter: letter(p.ordinal),
        ...(ended ? { status: status.get(p.id) ?? "untouched" } : {}),
      }));
      ctx.out(
        table(problems, ["letter", "id", "title", "points", ...(ended ? ["status"] : [])]),
      );
      if (ended && !contest.isManager) {
        ctx.info(
          "Upsolve with `nojv open <problem>`; submissions after the end count as practice.",
        );
      }
      return { contestId: id, problems };
    },
  },
  {
    path: ["contests", "create"],
    summary: "Create a contest (published at once unless --draft)",
    usage: `--id <contestId> --title <title> --summary <text> --starts <time> --ends <time> ${problemUsage}... ${optionalUsage} [--invite-code <code>] [--draft]`,
    options: {
      id: { type: "string", description: "Contest id used in links (a slug)" },
      ...settingOptions,
      ...problemOption,
      "invite-code": {
        type: "string",
        description: "Make the contest private; registering needs this code",
      },
      draft: { type: "boolean", description: "Create it as a draft instead of publishing" },
    },
    async run(ctx, values) {
      const { frozenAt, ...rest } = settings(values);
      const id = required(values, "id");
      const title = required(values, "title");
      const summary = required(values, "summary");
      const startsAt = required(values, "starts", time);
      const endsAt = required(values, "ends", (v, n) => time(v, n, { endOfDay: true }));
      const inviteCode = str(values, "invite-code");
      const client = await ctx.client();
      const problems = await contestProblems(client, values, () =>
        Promise.resolve("problem_count"),
      );
      if (!problems) throw new UsageError("Missing --problem.");
      const { body } = await client.contests.create({
        ...rest,
        id,
        title,
        summary,
        startsAt,
        endsAt,
        problems,
        ...(frozenAt ? { frozenAt } : {}),
        ...(inviteCode ? { inviteCode } : {}),
        draft: values.draft === true,
      });
      ctx.out(`Created ${body.id} (${phase(body)}).`);
      return body;
    },
  },
  {
    path: ["contests", "update"],
    summary:
      "Change a contest's settings or scoreboard freeze (problems: `nojv contests problems`)",
    usage: `<contestId> ${settingsUsage} [--unfreeze]`,
    positionals: 1,
    options: {
      ...settingOptions,
      unfreeze: { type: "boolean", description: "Remove the scoreboard freeze" },
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "contestId");
      const patch = settings(values);
      if (values.unfreeze === true && patch.frozenAt) {
        throw new UsageError("Use either --freeze-at or --unfreeze.");
      }
      const client = await ctx.client();
      const body = nothingToChange({
        ...patch,
        frozenAt: values.unfreeze === true ? null : patch.frozenAt,
      });
      const contest = await client.contests.update({ id, ...body });
      ctx.out(describe(contest));
      return contest;
    },
  },
  {
    path: ["contests", "publish"],
    summary: "Publish a draft contest",
    usage: "<contestId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "contestId");
      const contest = await (
        await ctx.client()
      ).contests.update({ id, visibility: "published" });
      ctx.out(`Published ${contest.id}; it starts ${localTime(contest.startsAt)}.`);
      return contest;
    },
  },
  {
    path: ["contests", "delete"],
    summary: "Delete a draft contest (needs --yes)",
    usage: "<contestId> --yes",
    positionals: 1,
    options: {
      yes: { type: "boolean", description: "Do it; without it, only show what would happen" },
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "contestId");
      const client = await ctx.client();
      if (values.yes !== true) {
        const contest = await client.contests.get({ id });
        return confirm(
          ctx,
          values,
          `delete draft contest ${contest.id} "${contest.title}" with ${String(contest.problems?.length ?? 0)} problems`,
          { contestId: id, deleted: false },
        );
      }
      await client.contests.delete({ id });
      ctx.out(`Deleted ${id}.`);
      return { contestId: id, deleted: true };
    },
  },
];
