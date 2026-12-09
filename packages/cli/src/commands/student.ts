import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Command, Context, Values } from "../lib/command";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import {
  findWorkspace,
  insideWorkspace,
  LANGUAGE_FILES,
  readWorkspaceFile,
  readSource,
  writeWorkspace,
  type Workspace,
  type WorkspaceContext,
  type WorkspaceLanguage,
} from "../lib/workspace";

const PENDING = new Set(["pending_upload", "queued", "compiling", "running"]);

function keepExisting(error: unknown): void {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
}

function str(values: Values, key: string): string | undefined {
  const value = values[key];
  return typeof value === "string" ? value : undefined;
}

function num(values: Values, key: string): number | undefined {
  const raw = str(values, key);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0)
    throw new UsageError(`--${key} must be a positive integer.`);
  return n;
}

function need(positionals: string[], index: number, name: string): string {
  const value = positionals[index];
  if (!value) throw new UsageError(`Missing <${name}>.`);
  return value;
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "problem"
  );
}

function isLanguage(value: string): value is WorkspaceLanguage {
  return value in LANGUAGE_FILES;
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

async function waitForVerdict(ctx: Context, submissionId: string, timeoutSec: number) {
  const client = await ctx.client();
  const deadline = Date.now() + timeoutSec * 1000;
  let last = await client.submissions.get({ id: submissionId });
  let delay = 1000;
  while (PENDING.has(last.status) && Date.now() < deadline) {
    await sleep(delay);
    delay = Math.min(delay + 500, 3000);
    last = await client.submissions.get({ id: submissionId });
  }
  return last;
}

function describeVerdict(result: {
  status: string;
  result: { score: number; runtimeMs: number; memoryKb?: number | undefined } | null;
}): string {
  if (PENDING.has(result.status)) return `${result.status} (still judging)`;
  const r = result.result;
  if (!r) return result.status;
  const memory = r.memoryKb === undefined ? "" : `, ${String(r.memoryKb)} KB`;
  return `${result.status}: score ${String(r.score)}, ${String(r.runtimeMs)} ms${memory}`;
}

async function resolveProblemRef(
  ctx: Context,
  ref: string,
  assignmentFlag: string | undefined,
): Promise<{ problemId: string; assignmentId: string | undefined }> {
  const slash = ref.indexOf("/");
  if (slash > 0 && !assignmentFlag) {
    const assignmentId = ref.slice(0, slash);
    const key = ref.slice(slash + 1);
    const assignment = await (await ctx.client()).assignments.get({ assignmentId });
    const match = assignment.problems.find(
      (p) =>
        p.letter.toLowerCase() === key.toLowerCase() ||
        p.problemId === key ||
        String(p.displayId) === key ||
        `p${String(assignment.problems.indexOf(p) + 1)}` === key.toLowerCase(),
    );
    if (!match) throw new UsageError(`No problem "${key}" in assignment ${assignmentId}.`);
    return { problemId: match.problemId, assignmentId };
  }
  return { problemId: ref, assignmentId: assignmentFlag };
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
    async run(ctx, _values, positionals) {
      const course = await (
        await ctx.client()
      ).courses.get({
        courseId: need(positionals, 0, "courseId"),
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
    options: { course: { type: "string" }, status: { type: "string" } },
    async run(ctx, values) {
      const status = str(values, "status") ?? "all";
      if (!["all", "open", "upcoming", "closed"].includes(status)) {
        throw new UsageError("--status must be all, open, upcoming or closed.");
      }
      const result = await (
        await ctx.client()
      ).assignments.list({
        courseId: str(values, "course"),
        status: status as "all",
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
    async run(ctx, _values, positionals) {
      const a = await (
        await ctx.client()
      ).assignments.get({
        assignmentId: need(positionals, 0, "assignmentId"),
      });
      ctx.out(
        `${a.title} (${a.courseTitle}) · ${a.status} · due ${localTime(a.dueAt ?? a.closesAt)}`,
      );
      ctx.out(`Score ${String(a.myScore)} / ${String(a.totalPoints)}\n`);
      ctx.out(
        table(
          a.problems.map((p) => ({
            letter: p.letter,
            problemId: p.problemId,
            title: p.title,
            points: p.points,
            best: p.myStatus?.bestScore ?? null,
            attempts: p.myStatus?.attempts ?? 0,
          })),
          ["letter", "problemId", "title", "points", "best", "attempts"],
        ),
      );
      return a;
    },
  },
  {
    path: ["problems", "list"],
    summary: "Browse problems",
    usage:
      "[--q <text>] [--difficulty easy|medium|hard] [--status solved|attempted|untried|bookmarked] [--tags a,b] [--limit N] [--cursor C]",
    options: {
      q: { type: "string" },
      difficulty: { type: "string" },
      status: { type: "string" },
      tags: { type: "string" },
      limit: { type: "string" },
      cursor: { type: "string" },
    },
    async run(ctx, values) {
      const result = await (
        await ctx.client()
      ).problems.list({
        q: str(values, "q"),
        difficulty: str(values, "difficulty") as "easy" | undefined,
        status: str(values, "status") as "solved" | undefined,
        tags: str(values, "tags"),
        limit: num(values, "limit"),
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
          ["#", "id", "title", "difficulty", "ac", "mine"],
        ),
      );
      if (result.nextCursor) ctx.out(`\nMore: --cursor ${result.nextCursor}`);
      return result;
    },
  },
  {
    path: ["problems", "show"],
    summary: "Read a problem statement",
    usage: "<problemId> [--assignment <assignmentId>]",
    options: { assignment: { type: "string" } },
    async run(ctx, values, positionals) {
      const problem = await (
        await ctx.client()
      ).problems.get({
        id: need(positionals, 0, "problemId"),
        assignmentId: str(values, "assignment"),
      });
      ctx.out(readme(problem));
      return problem;
    },
  },
  {
    path: ["problems", "bookmark"],
    summary: "Bookmark a problem (--remove to unbookmark)",
    usage: "<problemId> [--remove]",
    options: { remove: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = need(positionals, 0, "problemId");
      const result = await (
        await ctx.client()
      ).problems.bookmark({
        id,
        bookmarked: values.remove !== true,
      });
      ctx.out(result.bookmarked ? `Bookmarked ${id}.` : `Removed bookmark from ${id}.`);
      return result;
    },
  },
  {
    path: ["open"],
    summary: "Create a workspace directory for a problem: statement, samples, starter code",
    usage:
      "<problemId | assignmentId/letter> [--assignment <id>] [--language <lang>] [--dir <path>] [--force]",
    options: {
      assignment: { type: "string" },
      language: { type: "string" },
      dir: { type: "string" },
      force: { type: "boolean" },
    },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const { problemId, assignmentId } = await resolveProblemRef(
        ctx,
        need(positionals, 0, "problem"),
        str(values, "assignment"),
      );
      const problem = await client.problems.get({ id: problemId, assignmentId });
      let context: WorkspaceContext = { type: "practice" };
      let dirName = `${problem.displayId ? String(problem.displayId) : problem.id}-${slug(problem.title)}`;
      if (assignmentId) {
        const assignment = await client.assignments.get({ assignmentId });
        const entry = assignment.problems.find((p) => p.problemId === problem.id);
        context = {
          type: "assignment",
          assessmentId: assignment.id,
          courseId: assignment.courseId,
        };
        dirName = `${slug(assignment.title)}-${(entry?.letter ?? problem.id).toLowerCase()}`;
      }
      const allowed = problem.allowedLanguages;
      const requested =
        str(values, "language") ??
        (allowed.includes("cpp") || allowed.length === 0 ? "cpp" : allowed[0]);
      if (!requested || !isLanguage(requested)) {
        throw new UsageError(
          `Unknown language. Choose one of: ${Object.keys(LANGUAGE_FILES).join(", ")}.`,
        );
      }
      if (allowed.length > 0 && !allowed.includes(requested)) {
        throw new UsageError(`This problem accepts: ${allowed.join(", ")}.`);
      }
      const root = path.resolve(ctx.cwd, str(values, "dir") ?? dirName);
      if (existsSync(path.join(root, ".nojv")) && values.force !== true) {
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
      const files = problem.workspaceFiles.filter((f) => f.language === requested);
      let sourceFile: string = LANGUAGE_FILES[requested];
      let editableFiles: string[] | undefined;
      if (problem.type === "multi_file" && files.length > 0) {
        editableFiles = files
          .filter((f) => f.visibility === "editable" && insideWorkspace(root, f.path))
          .map((f) => f.path);
        sourceFile = editableFiles[0] ?? sourceFile;
        for (const file of files) {
          const target = insideWorkspace(root, file.path);
          if (!target) continue;
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, file.content, {
            flag: file.visibility === "editable" ? "wx" : "w",
          }).catch(keepExisting);
        }
      } else {
        await writeFile(
          path.join(root, sourceFile),
          problem.starterByLanguage[requested] ?? "",
          {
            flag: "wx",
          },
        ).catch(keepExisting);
      }
      const workspace: Workspace = {
        version: 1,
        url: await ctx.url(),
        problemId: problem.id,
        displayId: problem.displayId,
        title: problem.title,
        context,
        language: requested,
        sourceFile,
        ...(editableFiles ? { editableFiles } : {}),
        timeLimitMs: problem.timeLimitMs,
        memoryLimitMb: problem.memoryLimitMb,
        samples: problem.samples.map((s) => ({ input: s.input, output: s.output })),
      };
      await writeWorkspace(root, workspace);
      ctx.out(`Workspace ready: ${root}`);
      ctx.out(`Edit ${sourceFile}, then run \`nojv test\` and \`nojv submit\` there.`);
      return { root, workspace };
    },
  },
  {
    path: ["submit"],
    summary: "Submit the workspace's source and wait for the verdict",
    usage: "[file] [--language <lang>] [--no-wait] [--timeout <sec>]",
    options: {
      language: { type: "string" },
      "no-wait": { type: "boolean" },
      timeout: { type: "string" },
    },
    async run(ctx, values, positionals) {
      const { root, workspace } = await findWorkspace(ctx.cwd);
      const language = str(values, "language") ?? workspace.language;
      if (!isLanguage(language)) throw new UsageError(`Unknown language: ${language}`);
      const client = await ctx.client();
      const body =
        workspace.editableFiles && !positionals[0]
          ? {
              sourceFiles: await Promise.all(
                workspace.editableFiles.map(async (file) => ({
                  path: file,
                  content: await readWorkspaceFile(root, file),
                })),
              ),
            }
          : { sourceCode: await readSource(root, workspace, positionals[0]) };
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
      const result = await waitForVerdict(ctx, submissionId, num(values, "timeout") ?? 300);
      ctx.out(describeVerdict(result));
      return { submission: receipt.body, result };
    },
  },
  {
    path: ["problems", "reference"],
    summary: "Submit a reference solution; an accepted one lets the problem be published",
    usage: "<problem> <file...> --language <lang> [--timeout <sec>]",
    options: { language: { type: "string" }, timeout: { type: "string" } },
    async run(ctx, values, positionals) {
      const problemId = need(positionals, 0, "problem");
      const files = positionals.slice(1);
      if (files.length === 0) throw new UsageError("Pass the solution file(s).");
      const language = str(values, "language");
      if (!language || !isLanguage(language)) throw new UsageError("Pass --language.");
      const body =
        files.length === 1
          ? { sourceCode: await readFile(path.resolve(ctx.cwd, files[0] ?? ""), "utf8") }
          : {
              sourceFiles: await Promise.all(
                files.map(async (file) => ({
                  path: path.relative(ctx.cwd, path.resolve(ctx.cwd, file)),
                  content: await readFile(path.resolve(ctx.cwd, file), "utf8"),
                })),
              ),
            };
      const client = await ctx.client();
      const receipt = await client.submissions.create({
        context: { type: "practice" },
        problemId,
        language,
        referenceSolution: true,
        ...body,
      });
      ctx.info(`Submitted ${receipt.body.submissionId}. Judging...`);
      const result = await waitForVerdict(
        ctx,
        receipt.body.submissionId,
        num(values, "timeout") ?? 300,
      );
      ctx.out(describeVerdict(result));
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
      const { items } = await client.submissions.list({
        problemId: workspace.problemId,
        context: workspace.context,
        limit: 100,
      });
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
    summary: "Your submissions (for the workspace's problem when inside one)",
    usage: "[--problem <id>] [--limit N] [--cursor C]",
    options: {
      problem: { type: "string" },
      limit: { type: "string" },
      cursor: { type: "string" },
    },
    async run(ctx, values) {
      let problemId = str(values, "problem");
      let context: WorkspaceContext | undefined;
      if (!problemId) {
        const found = await findWorkspace(ctx.cwd).catch(() => null);
        problemId = found?.workspace.problemId;
        context = found?.workspace.context;
      }
      const result = await (
        await ctx.client()
      ).submissions.list({
        problemId,
        context,
        limit: num(values, "limit"),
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
    },
  },
  {
    path: ["submissions", "show"],
    summary: "A submission's status and per-case result",
    usage: "<submissionId> [--wait]",
    options: { wait: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = need(positionals, 0, "submissionId");
      const result =
        values.wait === true
          ? await waitForVerdict(ctx, id, 300)
          : await (await ctx.client()).submissions.get({ id });
      ctx.out(`${result.problemTitle} · ${describeVerdict(result)}`);
      for (const [i, c] of (result.result?.caseResults ?? []).entries()) {
        ctx.out(`  #${String(i + 1)} ${JSON.stringify(c)}`);
      }
      return result;
    },
  },
  {
    path: ["submissions", "source"],
    summary: "Download a submission's source",
    usage: "<submissionId> [--out <dir>]",
    options: { out: { type: "string" } },
    async run(ctx, values, positionals) {
      const result = await (
        await ctx.client()
      ).submissions.source({
        id: need(positionals, 0, "submissionId"),
      });
      const out = str(values, "out");
      if (out) {
        const root = path.resolve(ctx.cwd, out);
        for (const file of result.files) {
          const target = insideWorkspace(root, file.path);
          if (!target) continue;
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
    usage: "[--limit N] [--cursor C]",
    options: { limit: { type: "string" }, cursor: { type: "string" } },
    async run(ctx, values) {
      const result = await (
        await ctx.client()
      ).notifications.list({
        limit: num(values, "limit"),
        cursor: str(values, "cursor"),
      });
      ctx.out(`${String(result.unreadCount)} unread`);
      ctx.out(
        table(
          result.items.map((n) => ({
            id: n.id,
            when: localTime(n.createdAt),
            type: n.type,
            unread: n.readAt === null,
            link: n.linkUrl,
          })),
          ["id", "when", "type", "unread", "link"],
        ),
      );
      return result;
    },
  },
  {
    path: ["notifications", "read"],
    summary: "Mark one notification, or all with --all, as read",
    usage: "<notificationId> | --all",
    options: { all: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const result =
        values.all === true
          ? await client.notifications.markAllRead({ read: true })
          : await client.notifications.markRead({
              id: need(positionals, 0, "notificationId"),
              read: true,
            });
      ctx.out(`Marked ${String(result.updated)} as read.`);
      return result;
    },
  },
  {
    path: ["notifications", "clear"],
    summary: "Delete one notification, or every read one with --read",
    usage: "<notificationId> | --read --yes",
    options: { read: { type: "boolean" }, yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      if (values.read === true) {
        if (values.yes !== true) {
          ctx.out("This deletes every read notification. Run again with --yes to confirm.");
          return { deleted: false, dryRun: true };
        }
        await client.notifications.deleteRead({ status: "read" });
        ctx.out("Deleted read notifications.");
        return { deleted: true };
      }
      const id = need(positionals, 0, "notificationId");
      await client.notifications.delete({ id });
      ctx.out(`Deleted ${id}.`);
      return { deleted: true, id };
    },
  },
];
