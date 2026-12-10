import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { arg, int, oneOf, str } from "../lib/args";
import type { NojvClient } from "../lib/client";
import { confirm, type Command, type Context, type Values } from "../lib/command";
import { contextOptions, contextUsage, optionalContextOf } from "../lib/context";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { listFiles } from "../lib/files";
import { localTime, table } from "../lib/format";
import { resolveProblemRef } from "../lib/problem-ref";
import { describeVerdict, waitForVerdict } from "../lib/verdict";
import { languageForFile } from "../judge/cases";
import {
  findWorkspace,
  insideWorkspace,
  safeJoin,
  isLanguage,
  LANGUAGE_FILES,
  readWorkspaceFile,
  readSource,
  WORKSPACE_DIR,
  WORKSPACE_LANGUAGES,
  writeWorkspace,
  type Workspace,
  type WorkspaceContext,
  type WorkspaceLanguage,
} from "../lib/workspace";

type ProblemView = Awaited<ReturnType<NojvClient["problems"]["get"]>>;
type SubmissionView = Awaited<ReturnType<NojvClient["submissions"]["get"]>>;

const ASSIGNMENT_STATUSES = ["all", "open", "upcoming", "closed"] as const;
const DIFFICULTIES = ["easy", "medium", "hard"] as const;
const PROBLEM_STATUSES = ["solved", "attempted", "untried", "bookmarked"] as const;
const ACTIVITIES = ["assignment", "exam", "contest"] as const;

const languageOption = {
  type: "string",
  description: `Language: ${WORKSPACE_LANGUAGES.join(", ")}`,
} as const;
const limitOption = { type: "string", description: "Rows per page" } as const;
const cursorOption = {
  type: "string",
  description: "Cursor from a previous page's More: line",
} as const;
const timeoutOption = {
  type: "string",
  description: "Seconds to wait for the verdict (default 300)",
} as const;
const yesOption = {
  type: "boolean",
  description: "Do it; without --yes only show what would happen",
} as const;

function keepExisting(error: unknown): void {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "problem"
  );
}

function readme(problem: {
  title: string;
  displayId: number | null;
  statement: string;
  inputFormat: string;
  outputFormat: string;
  interactionFormat: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  samples: { input: string; output: string; explanation?: string | undefined }[];
}): string {
  const parts = [
    `# ${problem.displayId ? `${String(problem.displayId)}. ` : ""}${problem.title}`,
    `Time limit: ${String(problem.timeLimitMs)} ms · Memory limit: ${String(problem.memoryLimitMb)} MB`,
    problem.statement,
  ];
  if (problem.inputFormat) parts.push(`## Input\n\n${problem.inputFormat}`);
  if (problem.outputFormat) parts.push(`## Output\n\n${problem.outputFormat}`);
  if (problem.interactionFormat) parts.push(`## Interaction\n\n${problem.interactionFormat}`);
  problem.samples.forEach((sample, i) => {
    const n = String(i + 1);
    parts.push(
      `## Sample ${n}\n\nInput (samples/${n}.in):\n\n\`\`\`\n${sample.input}\n\`\`\`\n\nOutput (samples/${n}.out):\n\n\`\`\`\n${sample.output}\n\`\`\``,
    );
    if (sample.explanation) parts.push(sample.explanation);
  });
  return `${parts.join("\n\n")}\n`;
}

async function assignmentProblem(client: NojvClient, values: Values, positionals: string[]) {
  const assignment = str(values, "assignment");
  const { problemId, context } = await resolveProblemRef(
    client,
    arg(positionals, 0, "problem"),
    assignment ? { type: "assignment", id: assignment } : undefined,
  );
  return { problemId, assignmentId: context?.id };
}

async function assignmentContext(client: NojvClient, assignmentId: string) {
  const assignment = await client.assignments.get({ assignmentId });
  const context: WorkspaceContext = {
    type: "assignment",
    assessmentId: assignment.id,
    courseId: assignment.courseId,
  };
  return { assignment, context };
}

function chooseLanguage(
  problem: ProblemView,
  requested: WorkspaceLanguage | undefined,
): WorkspaceLanguage {
  if (problem.type === "special_env") {
    const inferred = problem.advancedRequiredPaths
      .map((file) => languageForFile(file))
      .find((language) => language !== null && isLanguage(language));
    return requested ?? (inferred && isLanguage(inferred) ? inferred : "cpp");
  }
  const accepted =
    problem.type === "multi_file"
      ? [
          ...new Set(
            problem.workspaceFiles
              .filter((f) => f.visibility === "editable")
              .map((f) => f.language),
          ),
        ].filter(isLanguage)
      : problem.allowedLanguages.filter(isLanguage);
  if (problem.type === "multi_file" && accepted.length === 0) {
    throw new CliError(
      "This multi-file problem has no starter files for any language yet.",
      EXIT.error,
      "no_workspace_files",
    );
  }
  const language =
    requested ?? (accepted.length === 0 || accepted.includes("cpp") ? "cpp" : accepted[0]);
  if (!language || (accepted.length > 0 && !accepted.includes(language))) {
    throw new UsageError(`This problem accepts: ${accepted.join(", ")}. Pass --language.`);
  }
  return language;
}

async function writeStarterFiles(
  root: string,
  problem: ProblemView,
  language: WorkspaceLanguage,
): Promise<
  Pick<Workspace, "sourceFile" | "editableFiles" | "workspaceFiles" | "requiredPaths">
> {
  const entry = LANGUAGE_FILES[language];
  if (problem.type === "special_env") {
    const required =
      problem.advancedRequiredPaths.length > 0 ? problem.advancedRequiredPaths : [entry];
    for (const file of required) {
      const target = safeJoin(root, file);
      if (file.endsWith("/")) {
        await mkdir(target, { recursive: true });
        continue;
      }
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, "", { flag: "wx" }).catch(keepExisting);
    }
    return {
      sourceFile: required.find((file) => !file.endsWith("/")) ?? entry,
      requiredPaths: required,
    };
  }
  const files = problem.workspaceFiles.filter(
    (f) => f.language === language && insideWorkspace(root, f.path),
  );
  if (problem.type !== "multi_file" || files.length === 0) {
    await writeFile(path.join(root, entry), problem.starterByLanguage[language] ?? "", {
      flag: "wx",
    }).catch(keepExisting);
    return { sourceFile: entry };
  }
  for (const file of files) {
    const target = path.join(root, file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.content, {
      flag: file.visibility === "editable" ? "wx" : "w",
    }).catch(keepExisting);
  }
  const editableFiles = files.filter((f) => f.visibility === "editable").map((f) => f.path);
  return {
    sourceFile: editableFiles.includes(entry) ? entry : (editableFiles[0] ?? entry),
    editableFiles,
    workspaceFiles: files.map((f) => f.path),
  };
}

async function requiredFiles(root: string, required: string[]): Promise<string[]> {
  const files = await Promise.all(
    required.map(async (entry) =>
      entry.endsWith("/")
        ? (
            await listFiles(safeJoin(root, entry)).catch(() => {
              throw new CliError(`Cannot read ${entry}.`, EXIT.usage, "source_missing");
            })
          ).map((file) => `${entry}${file}`)
        : [entry],
    ),
  );
  return files.flat();
}

function printVerdict(ctx: Context, result: SubmissionView, prefix = ""): void {
  ctx.out(`${prefix}${describeVerdict(result)}`);
  if (result.result && !result.result.accepted) ctx.out(result.result.feedback);
}

function caseTable(result: NonNullable<SubmissionView["result"]>): string {
  const groups = result.subtaskResults?.map((s, i) => ({
    subtask: s.label || `#${String(i + 1)}`,
    cases: s.cases,
  })) ?? [{ subtask: null, cases: result.caseResults ?? [] }];
  const rows = groups.flatMap((g) =>
    g.cases.map((c) => ({
      subtask: g.subtask,
      case: c.index + 1,
      verdict: c.verdict,
      ms: c.timeMs,
      kb: c.memoryKb ?? null,
    })),
  );
  return table(
    rows,
    result.subtaskResults
      ? ["subtask", "case", "verdict", "ms", "kb"]
      : ["case", "verdict", "ms", "kb"],
  );
}

function notificationSubject(params: Record<string, unknown>): string | null {
  return (
    [params.title, params.titleEn, params.questionPreview, params.courseName].find(
      (v): v is string => typeof v === "string" && v !== "",
    ) ?? null
  );
}

async function ownSubmissions(ctx: Context, client: NojvClient, values: Values) {
  const ref = str(values, "problem");
  let problemId: string | undefined;
  let context: WorkspaceContext | undefined;
  if (ref) {
    const resolved = await resolveProblemRef(client, ref);
    problemId = resolved.problemId;
    if (resolved.context) {
      context = (await assignmentContext(client, resolved.context.id)).context;
    }
  } else {
    const found = await findWorkspace(ctx.cwd).catch((error: unknown) => {
      if (error instanceof CliError && error.code === "no_workspace") return null;
      throw error;
    });
    problemId = found?.workspace.problemId;
    context = found?.workspace.context;
  }
  const result = await client.submissions.list({
    problemId,
    context,
    limit: int(values, "limit", { min: 1 }),
    cursor: str(values, "cursor"),
  });
  ctx.out(
    table(
      result.items.map((s) => ({
        id: s.id,
        submitted: localTime(s.submittedAt),
        language: s.language,
        status: s.status,
        score: s.result?.score ?? null,
        ms: s.result?.runtimeMs ?? null,
      })),
      ["id", "submitted", "language", "status", "score", "ms"],
    ),
  );
  if (result.nextCursor) ctx.out(`\nMore: --cursor ${result.nextCursor}`);
  return result;
}

async function activitySubmissions(
  ctx: Context,
  client: NojvClient,
  values: Values,
  activity: { type: (typeof ACTIVITIES)[number]; id: string },
) {
  const ref = str(values, "problem");
  const filterProblemId = ref && (await resolveProblemRef(client, ref, activity)).problemId;
  const result = await client.submissions.history({
    context: activity.type,
    id: activity.id,
    page: int(values, "page", { min: 1 }),
    filterProblemId,
    userSearch: str(values, "user"),
  });
  ctx.out(
    table(
      result.items.map((s) => ({
        id: s.id,
        submitted: localTime(s.createdAt),
        user: s.user ? (s.user.username ?? s.user.name) : null,
        problem: s.problem ? (s.problem.displayId ?? s.problem.id) : null,
        language: s.language,
        status: s.status,
        score: s.score,
      })),
      ["id", "submitted", "user", "problem", "language", "status", "score"],
    ),
  );
  ctx.out(
    `\nPage ${String(result.page)} of ${String(result.totalPages)} (${String(result.totalCount)} submissions)`,
  );
  if (result.page < result.totalPages) ctx.out(`More: --page ${String(result.page + 1)}`);
  return result;
}

export const studentCommands: Command[] = [
  {
    path: ["todo"],
    summary: "What is due: open and upcoming assignments, exams and contests",
    async run(ctx) {
      const { items } = await (await ctx.client()).upcoming.list();
      const rows = [...items].sort((a, b) =>
        (a.dueAt ?? a.closesAt).localeCompare(b.dueAt ?? b.closesAt),
      );
      ctx.out(
        table(
          rows.map((r) => ({
            type: r.type,
            id: r.id,
            title: r.title,
            course: r.courseTitle,
            opens: localTime(r.opensAt),
            due: localTime(r.dueAt ?? r.closesAt),
          })),
          ["type", "id", "title", "course", "opens", "due"],
        ),
      );
      return { items: rows };
    },
  },
  {
    path: ["courses", "list"],
    summary: "Courses you belong to",
    async run(ctx) {
      const result = await (await ctx.client()).courses.list();
      ctx.out(
        table(
          result.items.map((c) => ({ ...c, open: c.openAssignments })),
          ["id", "title", "role", "open", "upcomingExams", "archived"],
        ),
      );
      return result;
    },
  },
  {
    path: ["courses", "show"],
    summary: "Course overview and announcements",
    usage: "<courseId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const course = await (
        await ctx.client()
      ).courses.get({
        courseId: arg(positionals, 0, "courseId"),
      });
      ctx.out(
        `${course.title}  (${course.ownerDisplayName}, ${String(course.studentCount)} students)`,
      );
      for (const a of course.announcements) {
        ctx.out(
          `\n[${localTime(a.createdAt)}] ${a.pinned ? "📌 " : ""}${a.title}\n${a.content}`,
        );
      }
      return course;
    },
  },
  {
    path: ["assignments", "list"],
    summary: "Assignments across your courses",
    usage: "[--course <courseId>] [--status all|open|upcoming|closed]",
    options: {
      course: { type: "string", description: "Only this course's assignments" },
      status: {
        type: "string",
        description: `Filter by status: ${ASSIGNMENT_STATUSES.join(", ")} (default all)`,
      },
    },
    async run(ctx, values) {
      const result = await (
        await ctx.client()
      ).assignments.list({
        courseId: str(values, "course"),
        status: oneOf(values, "status", ASSIGNMENT_STATUSES) ?? "all",
      });
      ctx.out(
        table(
          result.items.map((a) => ({
            ...a,
            course: a.courseTitle,
            due: localTime(a.dueAt ?? a.closesAt),
            problems: a.problemCount,
          })),
          ["id", "title", "course", "status", "due", "problems"],
        ),
      );
      return result;
    },
  },
  {
    path: ["assignments", "show"],
    summary: "Assignment problems, points and your scores",
    usage: "<assignmentId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const a = await (
        await ctx.client()
      ).assignments.get({
        assignmentId: arg(positionals, 0, "assignmentId"),
      });
      ctx.out(
        `${a.title} (${a.courseTitle}) · ${a.status} · due ${localTime(a.dueAt ?? a.closesAt)}`,
      );
      ctx.out(`Score ${String(a.myScore)} / ${String(a.totalPoints)}\n`);
      ctx.out(
        table(
          a.problems.map((p) => ({
            letter: p.letter,
            open: `${a.id}/${p.letter}`,
            problemId: p.problemId,
            title: p.title,
            points: p.points,
            best: p.myStatus?.bestScore ?? null,
            attempts: p.myStatus?.attempts ?? 0,
          })),
          ["letter", "open", "title", "points", "best", "attempts"],
        ),
      );
      return a;
    },
  },
  {
    path: ["problems", "list"],
    summary: "Browse problems, or with --mine the problems you can edit (drafts included)",
    usage:
      "[--query <text>] [--difficulty easy|medium|hard] [--status solved|attempted|untried|bookmarked] [--tags <tag,...>] [--limit <n>] [--cursor <cursor>] | --mine",
    options: {
      query: { type: "string", description: "Search text" },
      difficulty: { type: "string", description: `Filter: ${DIFFICULTIES.join(", ")}` },
      status: { type: "string", description: `Your progress: ${PROBLEM_STATUSES.join(", ")}` },
      tags: { type: "string", description: "Comma-separated tags" },
      limit: limitOption,
      cursor: cursorOption,
      mine: {
        type: "boolean",
        description: "List the problems you can edit, with draft status and visibility",
      },
    },
    async run(ctx, values) {
      const client = await ctx.client();
      if (values.mine === true) {
        const others = ["query", "difficulty", "status", "tags", "limit", "cursor"].filter(
          (name) => values[name] !== undefined,
        );
        if (others.length > 0) {
          throw new UsageError(
            `--mine lists every problem you can edit; drop --${others.join(", --")}.`,
          );
        }
        const result = await client.problems.listEditable({});
        ctx.out(
          table(
            result.items.map((p) => ({ ...p, "#": p.displayId })),
            ["id", "#", "title", "status", "visibility", "difficulty"],
          ),
        );
        return result;
      }
      const result = await client.problems.list({
        q: str(values, "query"),
        difficulty: oneOf(values, "difficulty", DIFFICULTIES),
        status: oneOf(values, "status", PROBLEM_STATUSES),
        tags: str(values, "tags"),
        limit: int(values, "limit", { min: 1 }),
        cursor: str(values, "cursor"),
      });
      ctx.out(
        table(
          result.items.map((p) => ({
            ...p,
            "#": p.displayId,
            ac: `${String(Math.round(p.acceptanceRate * 100))}%`,
            mine: p.status,
          })),
          ["id", "#", "title", "difficulty", "ac", "mine"],
        ),
      );
      if (result.nextCursor) ctx.out(`\nMore: --cursor ${result.nextCursor}`);
      return result;
    },
  },
  {
    path: ["problems", "show"],
    summary: "Read a problem statement",
    usage: "<problem> [--assignment <assignmentId>]",
    positionals: 1,
    options: {
      assignment: {
        type: "string",
        description: "Read it as part of this assignment; <problem> may then be its letter",
      },
    },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const { problemId, assignmentId } = await assignmentProblem(client, values, positionals);
      const problem = await client.problems.get({ id: problemId, assignmentId });
      ctx.out(readme(problem));
      return problem;
    },
  },
  {
    path: ["problems", "bookmark"],
    summary: "Bookmark a problem (--remove to unbookmark)",
    usage: "<problem> [--remove]",
    positionals: 1,
    options: { remove: { type: "boolean", description: "Remove the bookmark instead" } },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const { problemId: id } = await resolveProblemRef(client, arg(positionals, 0, "problem"));
      const result = await client.problems.bookmark({ id, bookmarked: values.remove !== true });
      ctx.out(result.bookmarked ? `Bookmarked ${id}.` : `Removed bookmark from ${id}.`);
      return result;
    },
  },
  {
    path: ["open"],
    summary: "Create a workspace directory for a problem: statement, samples, starter code",
    usage:
      "<problem> [--assignment <assignmentId>] [--language <lang>] [--out <dir>] [--force]",
    positionals: 1,
    options: {
      assignment: {
        type: "string",
        description:
          "Open the problem as part of this assignment so submissions count; <problem> may then be its letter",
      },
      language: languageOption,
      out: {
        type: "string",
        description: "Workspace directory to create (default: named after the problem)",
      },
      force: {
        type: "boolean",
        description: "Refresh an existing workspace; edited files are kept",
      },
    },
    async run(ctx, values, positionals) {
      const requested = oneOf(values, "language", WORKSPACE_LANGUAGES);
      const client = await ctx.client();
      const { problemId, assignmentId } = await assignmentProblem(client, values, positionals);
      const problem = await client.problems.get({ id: problemId, assignmentId });
      let context: WorkspaceContext = { type: "practice" };
      let counted = "practice: not counted toward any assignment";
      let dirName = `${problem.displayId ? String(problem.displayId) : problem.id}-${slug(problem.title)}`;
      if (assignmentId) {
        const found = await assignmentContext(client, assignmentId);
        const entry = found.assignment.problems.find((p) => p.problemId === problem.id);
        context = found.context;
        counted = `assignment ${found.assignment.title}`;
        dirName = `${slug(found.assignment.title)}-${(entry?.letter ?? problem.id).toLowerCase()}`;
      }
      const language = chooseLanguage(problem, requested);
      const root = path.resolve(ctx.cwd, str(values, "out") ?? dirName);
      if (existsSync(path.join(root, WORKSPACE_DIR)) && values.force !== true) {
        throw new CliError(
          `${root} is already a workspace. Use --force to refresh it.`,
          EXIT.usage,
          "workspace_exists",
        );
      }
      await mkdir(path.join(root, "samples"), { recursive: true });
      await writeFile(path.join(root, "README.md"), readme(problem));
      for (const [i, sample] of problem.samples.entries()) {
        await writeFile(path.join(root, "samples", `${String(i + 1)}.in`), sample.input);
        await writeFile(path.join(root, "samples", `${String(i + 1)}.out`), sample.output);
      }
      const workspace: Workspace = {
        version: 1,
        url: await ctx.url(),
        problemId: problem.id,
        displayId: problem.displayId,
        title: problem.title,
        context,
        judgeType: problem.judgeType,
        language,
        ...(await writeStarterFiles(root, problem, language)),
        compare: problem.compare,
        timeLimitMs: problem.timeLimitMs,
        memoryLimitMb: problem.memoryLimitMb,
        samples: problem.samples.map((s) => ({ input: s.input, output: s.output })),
      };
      await writeWorkspace(root, workspace);
      ctx.out(`Workspace ready: ${root} (${counted})`);
      ctx.out(
        workspace.requiredPaths
          ? `Put your files at ${workspace.requiredPaths.join(", ")}, then run \`nojv submit\` there.`
          : `Edit ${workspace.sourceFile}, then run \`nojv test\` and \`nojv submit\` there.`,
      );
      return { root, workspace };
    },
  },
  {
    path: ["submit"],
    summary: "Submit the workspace's source and wait for the verdict",
    usage: "[<file>] [--language <lang>] [--no-wait] [--timeout <sec>]",
    positionals: 1,
    options: {
      language: languageOption,
      "no-wait": { type: "boolean", description: "Print the submission id and return at once" },
      timeout: timeoutOption,
    },
    async run(ctx, values, positionals) {
      const { root, workspace } = await findWorkspace(ctx.cwd);
      const language = oneOf(values, "language", WORKSPACE_LANGUAGES) ?? workspace.language;
      const file = positionals[0] ? path.resolve(ctx.cwd, positionals[0]) : undefined;
      const client = await ctx.client();
      if (workspace.requiredPaths && file) {
        throw new UsageError(
          "This Advanced problem submits its required paths; run `nojv submit` without a file.",
        );
      }
      const sourcePaths = workspace.requiredPaths
        ? await requiredFiles(root, workspace.requiredPaths)
        : file
          ? undefined
          : workspace.editableFiles;
      const body = sourcePaths
        ? {
            sourceFiles: await Promise.all(
              sourcePaths.map(async (file) => ({
                path: file,
                content: await readWorkspaceFile(root, file),
              })),
            ),
          }
        : { sourceCode: await readSource(root, workspace, file) };
      const receipt = await client.submissions.create({
        context: workspace.context,
        problemId: workspace.problemId,
        language,
        ...body,
      });
      const submissionId = receipt.body.submissionId;
      ctx.info(`Submitted ${submissionId}.`);
      if (values["no-wait"] === true) {
        ctx.out(submissionId);
        return { submission: receipt.body, result: null };
      }
      ctx.info("Judging...");
      const result = await waitForVerdict(client, submissionId, {
        timeoutSec: int(values, "timeout", { min: 1 }),
      });
      printVerdict(ctx, result);
      return { submission: receipt.body, result };
    },
  },
  {
    path: ["status"],
    summary: "Your best score and attempts for the workspace's problem",
    async run(ctx) {
      const { workspace } = await findWorkspace(ctx.cwd);
      const client = await ctx.client();
      if (workspace.context.type === "assignment") {
        const assignment = await client.assignments.get({
          assignmentId: workspace.context.assessmentId,
        });
        const entry = assignment.problems.find((p) => p.problemId === workspace.problemId);
        const status = {
          problemId: workspace.problemId,
          title: workspace.title,
          points: entry?.points ?? null,
          bestScore: entry?.myStatus?.bestScore ?? null,
          attempts: entry?.myStatus?.attempts ?? 0,
          lastSubmissionAt: entry?.myStatus?.lastSubmissionAt ?? null,
          assignment: {
            id: assignment.id,
            title: assignment.title,
            dueAt: assignment.dueAt,
            closesAt: assignment.closesAt,
          },
        };
        ctx.out(
          `${workspace.title}: best ${String(status.bestScore ?? "-")} / ${String(status.points ?? "-")}, ${String(status.attempts)} attempts · ${assignment.title} due ${localTime(assignment.dueAt ?? assignment.closesAt)}`,
        );
        return status;
      }
      const items = [];
      let cursor: string | undefined;
      do {
        const page = await client.submissions.list({
          problemId: workspace.problemId,
          context: workspace.context,
          limit: 100,
          cursor,
        });
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      const judged = items.filter((s) => s.result);
      const bestScore =
        judged.length > 0 ? Math.max(...judged.map((s) => s.result?.score ?? 0)) : null;
      const status = {
        problemId: workspace.problemId,
        title: workspace.title,
        bestScore,
        attempts: items.length,
        lastSubmissionAt: items[0]?.submittedAt ?? null,
      };
      ctx.out(
        `${workspace.title}: best ${String(bestScore ?? "-")}, ${String(items.length)} submissions`,
      );
      return status;
    },
  },
  {
    path: ["submissions", "list"],
    summary:
      "Your submissions (for the workspace's problem when inside one); staff: every submission in an activity",
    usage: `[--problem <problem>] [--limit <n>] [--cursor <cursor>] | (${contextUsage(ACTIVITIES)}) [--problem <problem>] [--user <text>] [--page <n>]`,
    options: {
      problem: {
        type: "string",
        description: "Only this problem (a letter works with --assignment)",
      },
      limit: limitOption,
      cursor: cursorOption,
      ...contextOptions(ACTIVITIES),
      user: {
        type: "string",
        description: "With an activity: usernames or names containing this text",
      },
      page: { type: "string", description: "With an activity: page number (50 per page)" },
    },
    async run(ctx, values) {
      const activity = optionalContextOf(values, ACTIVITIES);
      const misplaced = (activity ? ["limit", "cursor"] : ["user", "page"]).filter(
        (name) => values[name] !== undefined,
      );
      if (misplaced.length > 0) {
        throw new UsageError(
          activity
            ? "Page an activity listing with --page, not --limit or --cursor."
            : `${misplaced.map((name) => `--${name}`).join(" and ")} only work with ${contextUsage(ACTIVITIES)}.`,
        );
      }
      const client = await ctx.client();
      return activity
        ? activitySubmissions(ctx, client, values, activity)
        : ownSubmissions(ctx, client, values);
    },
  },
  {
    path: ["submissions", "show"],
    summary: "A submission's status and per-case result",
    usage: "<submissionId> [--wait] [--timeout <sec>]",
    positionals: 1,
    options: {
      wait: { type: "boolean", description: "Wait until judging finishes" },
      timeout: timeoutOption,
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "submissionId");
      const client = await ctx.client();
      const result =
        values.wait === true
          ? await waitForVerdict(client, id, { timeoutSec: int(values, "timeout", { min: 1 }) })
          : await client.submissions.get({ id });
      printVerdict(ctx, result, `${result.problemTitle} · `);
      if (result.result) ctx.out(`\n${caseTable(result.result)}`);
      return result;
    },
  },
  {
    path: ["submissions", "source"],
    summary: "Download a submission's source",
    usage: "<submissionId> [--out <dir>]",
    positionals: 1,
    options: {
      out: {
        type: "string",
        description: "Write the files under this directory instead of printing",
      },
    },
    async run(ctx, values, positionals) {
      const result = await (
        await ctx.client()
      ).submissions.source({
        id: arg(positionals, 0, "submissionId"),
      });
      const out = str(values, "out");
      if (out) {
        const root = path.resolve(ctx.cwd, out);
        for (const file of result.files) {
          const target = safeJoin(root, file.path);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, file.content);
        }
        ctx.out(`Wrote ${String(result.files.length)} file(s) to ${root}`);
      } else {
        for (const file of result.files) {
          if (result.files.length > 1) ctx.out(`==> ${file.path} <==`);
          ctx.out(file.content);
        }
      }
      return result;
    },
  },
  {
    path: ["notifications", "list"],
    summary: "Your notifications",
    usage: "[--limit <n>] [--cursor <cursor>]",
    options: { limit: limitOption, cursor: cursorOption },
    async run(ctx, values) {
      const result = await (
        await ctx.client()
      ).notifications.list({
        limit: int(values, "limit", { min: 1 }),
        cursor: str(values, "cursor"),
      });
      ctx.out(`${String(result.unreadCount)} unread`);
      ctx.out(
        table(
          result.items.map((n) => ({
            id: n.id,
            when: localTime(n.createdAt),
            type: n.type,
            about: notificationSubject(n.params),
            unread: n.readAt === null,
            link: n.linkUrl,
          })),
          ["id", "when", "type", "about", "unread", "link"],
        ),
      );
      if (result.nextCursor) ctx.out(`\nMore: --cursor ${result.nextCursor}`);
      return result;
    },
  },
  {
    path: ["notifications", "read"],
    summary: "Mark one notification, or all with --all, as read",
    usage: "<notificationId> | --all",
    positionals: 1,
    options: { all: { type: "boolean", description: "Mark every notification as read" } },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const result =
        values.all === true
          ? await client.notifications.markAllRead({ read: true })
          : await client.notifications.markRead({
              id: arg(positionals, 0, "notificationId"),
              read: true,
            });
      ctx.out(`Marked ${String(result.updated)} as read.`);
      return result;
    },
  },
  {
    path: ["notifications", "clear"],
    summary: "Delete one notification, or every read one with --read",
    usage: "<notificationId> --yes | --read --yes",
    positionals: 1,
    options: {
      read: { type: "boolean", description: "Delete every notification you have read" },
      yes: yesOption,
    },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      if (values.read === true) {
        const preview = confirm(ctx, values, "delete every read notification", {
          deleted: false,
        });
        if (preview) return preview;
        await client.notifications.deleteRead({ status: "read" });
        ctx.out("Deleted read notifications.");
        return { deleted: true };
      }
      const id = arg(positionals, 0, "notificationId");
      const preview = confirm(ctx, values, `delete notification ${id}`, { deleted: false, id });
      if (preview) return preview;
      await client.notifications.delete({ id });
      ctx.out(`Deleted ${id}.`);
      return { deleted: true, id };
    },
  },
];
