import type { NojvClient } from "../sdk/client";
import type { Command, Values } from "../lib/command";
import { UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";

const SCORING = ["problem_count", "weighted_count", "point_sum"] as const;
const BOARD = ["live", "frozen", "hidden"] as const;
const TEMPLATES = ["noComment", "readProblem", "yes", "no"] as const;

function str(values: Values, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

function one(positionals: string[], what: string): string {
  const [value, ...rest] = positionals;
  if (!value || rest.length > 0) throw new UsageError(`Give exactly one ${what}.`);
  return value;
}

function iso(value: string, flag: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new UsageError(`--${flag} is not a date: ${value}`);
  return date.toISOString();
}

function int(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new UsageError(`--${flag} must be an integer: ${value}`);
  return n;
}

function pick<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new UsageError(`--${flag} must be one of ${allowed.join(", ")}.`);
  }
  return value as T;
}

function list(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

function problemList(value: string) {
  return list(value).map((entry) => {
    const [problemId = "", points] = entry.split(":");
    return points === undefined
      ? { problemId }
      : { problemId, points: int(points, "problems") };
  });
}

function phase(contest: { visibility: string; startsAt: string; endsAt: string }): string {
  if (contest.visibility === "draft") return "draft";
  const now = Date.now();
  if (now < Date.parse(contest.startsAt)) return "upcoming";
  if (now < Date.parse(contest.endsAt)) return "running";
  return "ended";
}

const settingOptions = {
  title: { type: "string" },
  summary: { type: "string" },
  starts: { type: "string" },
  ends: { type: "string" },
  problems: { type: "string" },
  languages: { type: "string" },
  scoring: { type: "string" },
  scoreboard: { type: "string" },
  "freeze-at": { type: "string" },
  cooldown: { type: "string" },
  penalty: { type: "string" },
} as const;

const optionalUsage =
  "[--languages <lang,...>] [--scoring problem_count|weighted_count|point_sum] [--scoreboard live|frozen|hidden] [--freeze-at <time>] [--cooldown <sec>] [--penalty <min>]";
const settingsUsage = `[--title <t>] [--summary <s>] [--starts <time>] [--ends <time>] [--problems <id[:points],...>] ${optionalUsage}`;

type ContestPatch = Parameters<NojvClient["contests"]["update"]>[0];
type Settings = Omit<ContestPatch, "id" | "visibility" | "inviteCode">;

function settings(values: Values): Settings {
  const v = (name: string) => str(values, name);
  const out: Settings = {};
  const title = v("title");
  if (title !== undefined) out.title = title;
  const summary = v("summary");
  if (summary !== undefined) out.summary = summary;
  const starts = v("starts");
  if (starts !== undefined) out.startsAt = iso(starts, "starts");
  const ends = v("ends");
  if (ends !== undefined) out.endsAt = iso(ends, "ends");
  const problems = v("problems");
  if (problems !== undefined) out.problems = problemList(problems);
  const languages = v("languages");
  if (languages !== undefined) {
    out.allowedLanguages = list(languages) as NonNullable<Settings["allowedLanguages"]>;
  }
  const scoring = v("scoring");
  if (scoring !== undefined) out.scoringMode = pick(scoring, SCORING, "scoring");
  const board = v("scoreboard");
  if (board !== undefined) out.scoreboardMode = pick(board, BOARD, "scoreboard");
  const freezeAt = v("freeze-at");
  if (freezeAt !== undefined) out.frozenAt = iso(freezeAt, "freeze-at");
  const cooldown = v("cooldown");
  if (cooldown !== undefined) out.submitCooldownSec = int(cooldown, "cooldown");
  const penalty = v("penalty");
  if (penalty !== undefined) out.penaltyMinutesPerWrong = int(penalty, "penalty");
  return out;
}

interface ContestView {
  id: string;
  title: string;
  summary: string;
  visibility: string;
  startsAt: string;
  endsAt: string;
  frozenAt: string | null;
  scoringMode: string;
  scoreboardMode: string;
  allowedLanguages: string[];
  participantCount: number;
  isManager: boolean;
  inviteCode: string | null;
  problems: { id: string; ordinal: number; points: number; title: string }[] | null;
  registration: { status: string } | null;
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
          contest.problems.map((p) => ({ ...p, letter: String.fromCharCode(64 + p.ordinal) })),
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
      const { items } = await (await ctx.client()).contests.list();
      ctx.out(
        table(
          items.map((c) => ({
            ...c,
            status: phase(c),
            starts: localTime(c.startsAt),
            ends: localTime(c.endsAt),
            role: c.isManager ? "manager" : "",
          })),
          ["id", "title", "status", "starts", "ends", "score", "role"],
        ),
      );
      return items;
    },
  },
  {
    path: ["contests", "show"],
    summary: "Contest detail, problems and your registration",
    usage: "<contest>",
    async run(ctx, _values, positionals) {
      const contest = await (
        await ctx.client()
      ).contests.get({
        id: one(positionals, "contest id"),
      });
      ctx.out(describe(contest));
      return contest;
    },
  },
  {
    path: ["contests", "register"],
    summary: "Register for a contest; a private contest needs --code",
    usage: "<contest> [--code <invite code>]",
    options: { code: { type: "string" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "contest id");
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
    usage: "<contest>",
    async run(ctx, _values, positionals) {
      const id = one(positionals, "contest id");
      await (await ctx.client()).contests.unregister({ id });
      ctx.out(`Not registered for ${id}.`);
      return { contestId: id, registered: false };
    },
  },
  {
    path: ["contests", "scoreboard"],
    summary: "Contest scoreboard (live for organisers, frozen view for others)",
    usage: "<contest> [--top <n>]",
    options: { top: { type: "string" } },
    async run(ctx, values, positionals) {
      const board = await (
        await ctx.client()
      ).contests.scoreboard({
        id: one(positionals, "contest id"),
      });
      const top = str(values, "top");
      const entries = top ? board.entries.slice(0, int(top, "top")) : board.entries;
      const letters = board.problems.map((p) => String.fromCharCode(64 + p.ordinal));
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
    summary: "List a contest's problems, with your status after it ends; --set replaces them",
    usage: "<contest> [--set <id[:points],...>]",
    options: { set: { type: "string" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "contest id");
      const client = await ctx.client();
      const set = str(values, "set");
      const contest = set
        ? await client.contests.update({ id, problems: problemList(set) })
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
        letter: String.fromCharCode(64 + p.ordinal),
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
    usage: `--id <slug> --title <t> --summary <s> --starts <time> --ends <time> --problems <id[:points],...> ${optionalUsage} [--invite-code <code>] [--draft]`,
    options: {
      id: { type: "string" },
      ...settingOptions,
      "invite-code": { type: "string" },
      draft: { type: "boolean" },
    },
    async run(ctx, values) {
      const s = settings(values);
      const id = str(values, "id");
      const required: [string, unknown][] = [
        ["id", id],
        ["title", s.title],
        ["summary", s.summary],
        ["starts", s.startsAt],
        ["ends", s.endsAt],
        ["problems", s.problems],
      ];
      const missing = required.filter(([, v]) => v === undefined).map(([name]) => `--${name}`);
      if (missing.length > 0) throw new UsageError(`Missing ${missing.join(", ")}.`);
      const code = str(values, "invite-code");
      const { frozenAt, ...rest } = s;
      const { body } = await (
        await ctx.client()
      ).contests.create({
        ...rest,
        id: id ?? "",
        title: s.title ?? "",
        summary: s.summary ?? "",
        startsAt: s.startsAt ?? "",
        endsAt: s.endsAt ?? "",
        problems: s.problems ?? [],
        ...(frozenAt ? { frozenAt } : {}),
        ...(code ? { inviteCode: code } : {}),
        draft: values.draft === true,
      });
      ctx.out(`Created ${body.id} (${phase(body)}).`);
      return body;
    },
  },
  {
    path: ["contests", "update"],
    summary: "Change a contest's settings, problems or scoreboard freeze",
    usage: `<contest> ${settingsUsage} [--unfreeze]`,
    options: { ...settingOptions, unfreeze: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "contest id");
      const patch = settings(values);
      if (values.unfreeze && patch.frozenAt) {
        throw new UsageError("Use either --freeze-at or --unfreeze.");
      }
      const body = values.unfreeze ? { ...patch, frozenAt: null } : patch;
      if (Object.keys(body).length === 0) throw new UsageError("Nothing to change.");
      const contest = await (await ctx.client()).contests.update({ id, ...body });
      ctx.out(describe(contest));
      return contest;
    },
  },
  {
    path: ["contests", "publish"],
    summary: "Publish a draft contest",
    usage: "<contest>",
    async run(ctx, _values, positionals) {
      const id = one(positionals, "contest id");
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
    usage: "<contest> --yes",
    options: { yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "contest id");
      const client = await ctx.client();
      if (values.yes !== true) {
        const contest = await client.contests.get({ id });
        ctx.out(
          `Would delete draft contest ${contest.id} "${contest.title}" with ${String(contest.problems?.length ?? 0)} problems. Run again with --yes.`,
        );
        return { contestId: id, deleted: false };
      }
      await client.contests.delete({ id });
      ctx.out(`Deleted ${id}.`);
      return { contestId: id, deleted: true };
    },
  },
];

const contextOptions = {
  contest: { type: "string" },
  assignment: { type: "string" },
  exam: { type: "string" },
} as const;

function contextOf(values: Values) {
  const given = (["contest", "assignment", "exam"] as const)
    .map((type) => [type, str(values, type)] as const)
    .filter((entry): entry is readonly ["contest" | "assignment" | "exam", string] =>
      Boolean(entry[1]),
    );
  const [entry, ...rest] = given;
  if (!entry || rest.length > 0) {
    throw new UsageError("Give exactly one of --contest, --assignment or --exam.");
  }
  return entry;
}

interface ClarificationView {
  id: string;
  problem: { title: string } | null;
  questionText: string;
  answerText: string | null;
  state: string;
  isPublic: boolean;
  isMine: boolean;
  askedBy: { username: string } | null;
  createdAt: string;
}

function clarificationRows(items: ClarificationView[]) {
  return items.map((c) => ({
    id: c.id,
    state: c.state,
    problem: c.problem?.title ?? "",
    from: c.askedBy?.username ?? (c.isMine ? "you" : ""),
    public: c.isPublic,
    question: c.questionText,
    answer: c.answerText ?? "",
    asked: localTime(c.createdAt),
  }));
}

const clarificationColumns = ["id", "state", "problem", "from", "public", "question", "answer"];

export const clarificationCommands: Command[] = [
  {
    path: ["clarifications", "list"],
    summary: "Questions and answers of a contest, assignment or exam",
    usage: "--contest <id> | --assignment <id> | --exam <id> [--since <time>]",
    options: { ...contextOptions, since: { type: "string" } },
    async run(ctx, values) {
      const [type, id] = contextOf(values);
      const since = str(values, "since");
      const { items } = await (
        await ctx.client()
      ).clarifications.list({
        [`${type}Id`]: id,
        ...(since ? { since: iso(since, "since") } : {}),
      });
      ctx.out(table(clarificationRows(items), clarificationColumns));
      return items;
    },
  },
  {
    path: ["clarifications", "ask"],
    summary: "Ask a question in an assignment, or in a contest after it ends (not exams)",
    usage: "--assignment <id> | --contest <id> [--problem <id>] <question...>",
    options: { ...contextOptions, problem: { type: "string" } },
    async run(ctx, values, positionals) {
      const [type, id] = contextOf(values);
      const questionText = positionals.join(" ").trim();
      if (questionText.length < 10) {
        throw new UsageError("The question must be at least 10 characters.");
      }
      const problemId = str(values, "problem");
      const context =
        type === "contest"
          ? { type, contestId: id }
          : type === "exam"
            ? { type, examId: id }
            : { type, assignmentId: id };
      const { body } = await (
        await ctx.client()
      ).clarifications.create({
        context,
        questionText,
        ...(problemId ? { problemId } : {}),
      });
      ctx.out(`Asked ${body.id}.`);
      return body;
    },
  },
  {
    path: ["clarifications", "answer"],
    summary:
      "Answer a question for everyone (--private for the asker only), or with a public --template",
    usage: `<clarification> (<answer...> [--private] | --template ${TEMPLATES.join("|")})`,
    options: { template: { type: "string" }, private: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const [id, ...words] = positionals;
      if (!id) throw new UsageError("Give the clarification id.");
      const text = words.join(" ").trim();
      const template = str(values, "template");
      if (Boolean(text) === Boolean(template)) {
        throw new UsageError("Give either an answer or --template.");
      }
      if (template && values.private === true) {
        throw new UsageError("Standard replies are always public.");
      }
      const row = await (
        await ctx.client()
      ).clarifications.answer({
        id,
        ...(template
          ? { template: pick(template, TEMPLATES, "template") }
          : { answerText: text, isPublic: values.private !== true }),
      });
      ctx.out(`Answered ${row.id}${row.isPublic ? " for everyone" : " privately"}.`);
      return row;
    },
  },
  {
    path: ["clarifications", "dismiss"],
    summary: "Dismiss a question without answering",
    usage: "<clarification>",
    async run(ctx, _values, positionals) {
      const row = await (
        await ctx.client()
      ).clarifications.dismiss({
        id: one(positionals, "clarification id"),
        state: "dismissed",
      });
      ctx.out(`Dismissed ${row.id}.`);
      return row;
    },
  },
  {
    path: ["clarifications", "delete"],
    summary: "Delete a question (needs --yes)",
    usage: "<clarification> --yes",
    options: { yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = one(positionals, "clarification id");
      const client = await ctx.client();
      if (values.yes !== true) {
        const row = await client.clarifications.get({ id });
        ctx.out(`Would delete ${row.id}: "${row.questionText}". Run again with --yes.`);
        return { clarificationId: id, deleted: false };
      }
      await client.clarifications.delete({ id });
      ctx.out(`Deleted ${id}.`);
      return { clarificationId: id, deleted: true };
    },
  },
];
