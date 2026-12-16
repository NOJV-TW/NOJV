import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import JSZip from "jszip";
import {
  problemDifficultySchema,
  problemTags,
  problemVisibilitySchema,
  supportedLanguages,
} from "@nojv/core";

import { arg, csv, int, list, nothingToChange, num, oneOf, required, str } from "../lib/args";
import type { NojvClient } from "../lib/client";
import { confirm, type Command, type Context, type Values } from "../lib/command";
import { CliError, EXIT, NojvApiError, UsageError, exitCodeFor } from "../lib/errors";
import { listFiles, readJson, readText, writeOut } from "../lib/files";
import { table } from "../lib/format";
import { problemArg } from "../lib/problem-ref";
import { describeVerdict, waitForVerdict } from "../lib/verdict";
import { languageForFile } from "../judge/cases";
import { safeJoin, WORKSPACE_DIR } from "../lib/workspace";

const BUNDLE_MARKER = path.join(WORKSPACE_DIR, "bundle.json");
const BUNDLE_ENTRY =
  /^(testcases\/\d+\/(input|answer)\.txt|subtasks\.json|workspace\/.+|(checker|interactor)\.(cpp|py))$/;

type Update = Parameters<NojvClient["problems"]["update"]>[0];
type SetWorkspace = Parameters<NojvClient["problems"]["setWorkspace"]>[0];

const yes = {
  type: "boolean",
  description: "Do it; without it, only show what would happen",
} as const;

function scriptLanguage(file: string, values: Values): "python" | "cpp" {
  const language =
    oneOf(values, "language", ["python", "cpp"] as const) ??
    ({ ".py": "python", ".cpp": "cpp", ".cc": "cpp" } as const)[path.extname(file)];
  if (language === undefined) {
    throw new UsageError("Pass --language python or --language cpp.");
  }
  return language;
}

const updateOptions = {
  title: { type: "string", description: "Problem title" },
  "statement-file": { type: "string", description: "Statement Markdown file" },
  "input-format-file": { type: "string", description: "Input format Markdown file" },
  "output-format-file": { type: "string", description: "Output format Markdown file" },
  "interaction-format-file": {
    type: "string",
    description: "Interaction format Markdown file (interactive problems)",
  },
  difficulty: { type: "string", description: "easy, medium or hard" },
  tags: { type: "string", description: "Comma-separated tags, replacing the current ones" },
  "time-limit": { type: "string", description: "Time limit in milliseconds" },
  "memory-limit": { type: "string", description: "Memory limit in MB" },
  "samples-file": {
    type: "string",
    description: "JSON file with the samples, replacing the current ones",
  },
  visibility: { type: "string", description: "private or public" },
  "admin-may-publish": {
    type: "string",
    description: "true or false: whether a platform admin may publish it for you",
  },
  judge: {
    type: "string",
    description: "standard (use `problems checker|interactor set` for the others)",
  },
  "case-insensitive": {
    type: "boolean",
    description: "With --judge standard: compare output ignoring case",
  },
  "float-tolerance": {
    type: "string",
    description: "With --judge standard: allowed error for floating-point output, e.g. 1e-6",
  },
} as const;

const updateUsage =
  "[--title <text>] [--statement-file <md>] [--input-format-file <md>] [--output-format-file <md>] [--interaction-format-file <md>] [--difficulty easy|medium|hard] [--tags <tag,...>] [--time-limit <ms>] [--memory-limit <mb>] [--samples-file <json>] [--visibility private|public] [--admin-may-publish true|false] [--judge standard [--case-insensitive] [--float-tolerance <x>]]";

async function buildUpdate(ctx: Context, values: Values): Promise<Omit<Update, "id">> {
  const update: Omit<Update, "id"> = {};
  const title = str(values, "title");
  if (title !== undefined) update.title = title;
  const files = {
    statement: "statement-file",
    inputFormat: "input-format-file",
    outputFormat: "output-format-file",
    interactionFormat: "interaction-format-file",
  } as const;
  for (const [field, flag] of Object.entries(files)) {
    const file = str(values, flag);
    if (file !== undefined) update[field as keyof typeof files] = await readText(ctx, file);
  }
  const difficulty = oneOf(values, "difficulty", problemDifficultySchema.options);
  if (difficulty !== undefined) update.difficulty = difficulty;
  const tags = csv(values, "tags");
  if (tags !== undefined) {
    update.tags = tags.map((tag) => {
      const match = problemTags.find((known) => known === tag);
      if (!match) throw new UsageError(`Unknown tag: ${tag}. Use ${problemTags.join(", ")}.`);
      return match;
    });
  }
  const timeLimitMs = int(values, "time-limit");
  if (timeLimitMs !== undefined) update.timeLimitMs = timeLimitMs;
  const memoryLimitMb = int(values, "memory-limit");
  if (memoryLimitMb !== undefined) update.memoryLimitMb = memoryLimitMb;
  const samples = str(values, "samples-file");
  if (samples !== undefined)
    update.samples = (await readJson(ctx, samples)) as Update["samples"];
  const visibility = oneOf(values, "visibility", problemVisibilitySchema.options);
  if (visibility !== undefined) update.visibility = visibility;
  const consent = oneOf(values, "admin-may-publish", ["true", "false"] as const);
  if (consent !== undefined) update.adminMayPublish = consent === "true";
  return update;
}

function judgeConfig(values: Values) {
  const judge = str(values, "judge");
  const floatTolerance = num(values, "float-tolerance");
  if (judge === undefined) {
    if (values["case-insensitive"] || floatTolerance !== undefined) {
      throw new UsageError("--case-insensitive and --float-tolerance need --judge standard.");
    }
    return undefined;
  }
  if (judge !== "standard") {
    throw new UsageError(
      "Use `nojv problems checker set` or `nojv problems interactor set` for checker or interactive judging.",
    );
  }
  return {
    type: "standard" as const,
    compare: {
      caseSensitive: values["case-insensitive"] !== true,
      floatTolerance: floatTolerance ?? null,
    },
  };
}

async function readEdits(ctx: Context, values: Values) {
  return { update: await buildUpdate(ctx, values), judge: judgeConfig(values) };
}

async function applyEdits(
  client: NojvClient,
  id: string,
  { update, judge }: Awaited<ReturnType<typeof readEdits>>,
) {
  const result =
    Object.keys(update).length > 0 ? await client.problems.update({ id, ...update }) : { id };
  if (judge) await client.problems.setJudgeConfig({ id: result.id, judgeConfig: judge });
  return { id: result.id, fields: Object.keys(update), judgeChanged: judge !== undefined };
}

async function readBundleMarker(root: string): Promise<string | undefined> {
  try {
    const raw = JSON.parse(await readFile(path.join(root, BUNDLE_MARKER), "utf8")) as {
      problemId?: unknown;
    };
    return typeof raw.problemId === "string" ? raw.problemId : undefined;
  } catch {
    return undefined;
  }
}

async function caseFiles(ctx: Context, values: Values) {
  const inputs = list(values, "input") ?? [];
  const answers = list(values, "answer") ?? [];
  const dir = str(values, "from");
  if (dir !== undefined) {
    const root = path.resolve(ctx.cwd, dir);
    let names: string[];
    try {
      names = await readdir(root);
    } catch {
      throw new CliError(`Cannot read ${root}.`, EXIT.usage, "file_missing");
    }
    for (const name of names.filter((n) => n.endsWith(".in")).sort()) {
      const stem = name.slice(0, -3);
      const answer = [`${stem}.out`, `${stem}.ans`].find((n) => names.includes(n));
      if (!answer)
        throw new UsageError(`${name} has no ${stem}.out or ${stem}.ans next to it.`);
      inputs.push(path.join(dir, name));
      answers.push(path.join(dir, answer));
    }
  }
  if (inputs.length === 0) throw new UsageError("Pass --input/--answer pairs or --from <dir>.");
  if (inputs.length !== answers.length) {
    throw new UsageError("Every --input needs a matching --answer.");
  }
  return Promise.all(
    inputs.map(async (input, i) => ({
      input: await readText(ctx, input),
      output: await readText(ctx, answers[i] ?? ""),
    })),
  );
}

function judgeScriptCommands(role: "checker" | "interactor"): Command[] {
  return [
    {
      path: ["problems", role, "set"],
      summary: `Upload the ${role} script (switches the problem to ${role === "checker" ? "checker" : "interactive"} judging)`,
      usage: "<problem> <file> [--language python|cpp]",
      positionals: 2,
      options: {
        language: {
          type: "string",
          description: "python or cpp (default: from the file extension)",
        },
      },
      async run(ctx, values, positionals) {
        const id = await problemArg(ctx, arg(positionals, 0, "problem"));
        const file = arg(positionals, 1, "file");
        const language = scriptLanguage(file, values);
        const content = await readText(ctx, file);
        const client = await ctx.client();
        const input = { id, language, content };
        await (role === "checker"
          ? client.problems.setChecker(input)
          : client.problems.setInteractor(input));
        ctx.out(`Uploaded the ${language} ${role} for ${id}.`);
        return { id, role, language, bytes: Buffer.byteLength(content) };
      },
    },
    {
      path: ["problems", role, "get"],
      summary: `Print the ${role} script, or save it with --out`,
      usage: "<problem> [--out <file>]",
      positionals: 1,
      options: { out: { type: "string", description: "Save the script to this file" } },
      async run(ctx, values, positionals) {
        const id = await problemArg(ctx, arg(positionals, 0, "problem"));
        const client = await ctx.client();
        const script = await (role === "checker"
          ? client.problems.getChecker({ id })
          : client.problems.getInteractor({ id }));
        const out = str(values, "out");
        if (out !== undefined) {
          const target = await writeOut(ctx, out, script.content);
          ctx.out(`Saved the ${script.language} ${role} to ${target}.`);
          return { id, role, language: script.language, file: target };
        }
        if (!ctx.json) process.stdout.write(script.content);
        return { id, role, ...script };
      },
    },
  ];
}

export const problemAuthoringCommands: Command[] = [
  {
    path: ["problems", "create"],
    summary:
      "Create a draft problem, optionally setting its fields; --advanced makes an Advanced (special_env) draft",
    usage: `(--advanced | ${updateUsage})`,
    options: {
      advanced: {
        type: "boolean",
        description:
          "Create an Advanced (special_env) draft; set its images next with `problems advanced set`",
      },
      ...updateOptions,
    },
    async run(ctx, values) {
      const edits = await readEdits(ctx, values);
      const advanced = values.advanced === true;
      if (advanced && (Object.keys(edits.update).length > 0 || edits.judge)) {
        throw new UsageError(
          "--advanced takes no field flags: create the draft, set its images with `nojv problems advanced set`, then use `nojv problems update`.",
        );
      }
      const client = await ctx.client();
      const created = await client.problems.create({
        mode: advanced ? "advanced" : "standard",
      });
      const id = created.body.id;
      let fields: string[];
      try {
        ({ fields } = await applyEdits(client, id, edits));
      } catch (error) {
        ctx.info(
          `Created draft ${id}, but could not apply the edits. Fix them with \`nojv problems update ${id}\` or remove it with \`nojv problems delete ${id} --yes\`.`,
        );
        if (error instanceof NojvApiError) {
          throw new NojvApiError({ ...error.problem, draftId: id }, error.retryAfterSec);
        }
        throw new CliError(
          `Created draft ${id}, but could not apply the edits: ${error instanceof Error ? error.message : String(error)}`,
          exitCodeFor(error),
          "create_incomplete",
        );
      }
      ctx.out(
        advanced
          ? `Created Advanced draft ${id}. Set its images with \`nojv problems advanced set ${id} --run-image <ref> --grade-image <ref>\`.`
          : `Created draft problem ${id}. Edit it with \`nojv problems update ${id}\`.`,
      );
      return { id, mode: created.body.mode, fields };
    },
  },
  {
    path: ["problems", "update"],
    summary: "Change a problem's metadata, statement, limits, samples, tags or visibility",
    usage: `<problem> ${updateUsage}`,
    positionals: 1,
    options: updateOptions,
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const edits = await readEdits(ctx, values);
      nothingToChange({ ...edits.update, judge: edits.judge });
      const edited = await applyEdits(await ctx.client(), id, edits);
      if (edited.id !== id) ctx.out(`Published a public copy as ${edited.id}.`);
      else
        ctx.out(
          `Updated ${id}: ${[...edited.fields, ...(edited.judgeChanged ? ["judge"] : [])].join(", ")}.`,
        );
      return edited;
    },
  },
  {
    path: ["problems", "delete"],
    summary: "Delete a draft problem (needs --yes)",
    usage: "<problem> --yes",
    positionals: 1,
    options: { yes },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const client = await ctx.client();
      const problem = await client.problems.get({ id });
      const target = { id, title: problem.title, status: problem.status };
      const preview = confirm(
        ctx,
        values,
        `delete ${problem.status} problem ${id} "${problem.title}"`,
        {
          deleted: false,
          problem: target,
        },
      );
      if (preview) return preview;
      await client.problems.delete({ id });
      ctx.out(`Deleted problem ${id}.`);
      return { deleted: true, problem: target };
    },
  },
  {
    path: ["problems", "publish"],
    summary: "Publish a draft; --public publishes a public copy of a private problem",
    usage: "<problem> [--public]",
    positionals: 1,
    options: {
      public: { type: "boolean", description: "Publish it as a public problem" },
    },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const client = await ctx.client();
      const result = await client.problems.update({
        id,
        status: "published",
        ...(values.public === true ? { visibility: "public" as const } : {}),
      });
      ctx.out(
        result.id === id
          ? `Published ${id}.`
          : `Published a public copy of ${id} as ${result.id}.`,
      );
      return { id: result.id, source: id };
    },
  },
  {
    path: ["problems", "reference"],
    summary: "Submit a reference solution; an accepted one lets the problem be published",
    usage: "<problem> <file>... [--language <lang>] [--timeout <sec>]",
    positionals: Infinity,
    options: {
      language: {
        type: "string",
        description: `One of ${supportedLanguages.join(", ")} (default: from the first file's extension)`,
      },
      timeout: { type: "string", description: "Seconds to wait for the verdict" },
    },
    async run(ctx, values, positionals) {
      const problemId = await problemArg(ctx, arg(positionals, 0, "problem"));
      const files = positionals.slice(1);
      const [first] = files;
      if (first === undefined) throw new UsageError("Pass the solution file(s).");
      const language = oneOf(values, "language", supportedLanguages) ?? languageForFile(first);
      if (!language) {
        throw new UsageError(`Pass --language (one of ${supportedLanguages.join(", ")}).`);
      }
      const timeoutSec = int(values, "timeout", { min: 1 });
      const body =
        files.length === 1
          ? { sourceCode: await readText(ctx, first) }
          : {
              sourceFiles: await Promise.all(
                files.map(async (file) => ({
                  path: path.relative(ctx.cwd, path.resolve(ctx.cwd, file)),
                  content: await readText(ctx, file),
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
      const result = await waitForVerdict(client, receipt.body.submissionId, { timeoutSec });
      ctx.out(describeVerdict(result));
      return { submission: receipt.body, result };
    },
  },
  {
    path: ["problems", "fork"],
    summary: "Copy a published public problem into a new private draft",
    usage: "<problem>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const result = await (await ctx.client()).problems.fork({ id });
      ctx.out(`Forked ${id} into draft ${result.body.id}.`);
      return { id: result.body.id, source: id };
    },
  },
  {
    path: ["problems", "pull"],
    summary:
      "Download the problem bundle (test cases, subtasks.json, workspace, checker, interactor) into a directory",
    usage: "<problem> [--out <dir>]",
    positionals: 1,
    options: {
      out: { type: "string", description: "Directory to unpack into (default: problem-<id>)" },
    },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const root = path.resolve(ctx.cwd, str(values, "out") ?? `problem-${id}`);
      const bundle = await (await ctx.client()).problems.exportBundle({ id });
      const zip = await JSZip.loadAsync(await bundle.arrayBuffer());
      const entries = Object.values(zip.files)
        .filter((entry) => !entry.dir)
        .map((entry) => ({ entry, target: safeJoin(root, entry.name) }));
      for (const { entry, target } of entries) {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, await entry.async("uint8array"));
      }
      const files = entries.map(({ entry }) => entry.name);
      await writeOut(
        ctx,
        path.join(root, BUNDLE_MARKER),
        `${JSON.stringify({ url: await ctx.url(), problemId: id }, null, 2)}\n`,
      );
      ctx.out(`Pulled ${String(files.length)} files into ${root}.`);
      return { id, dir: root, files };
    },
  },
  {
    path: ["problems", "push"],
    summary:
      "Replace a problem's test cases and subtasks, workspace, checker and interactor from a directory; without subtasks.json every case goes into one subtask of weight 1 (needs --yes)",
    usage: "[<dir>] [--problem <problem>] --yes",
    positionals: 1,
    options: {
      problem: { type: "string", description: "Problem id (default: the one `pull` recorded)" },
      yes,
    },
    async run(ctx, values, positionals) {
      const root = path.resolve(ctx.cwd, positionals[0] ?? ".");
      const ref = str(values, "problem");
      const id = ref ? await problemArg(ctx, ref) : await readBundleMarker(root);
      if (!id) {
        throw new UsageError(
          `No problem id: pass --problem or run \`nojv problems pull\` first.`,
        );
      }
      const files = (await listFiles(root)).filter((f) => BUNDLE_ENTRY.test(f));
      if (files.length === 0) throw new UsageError(`${root} has no bundle files.`);
      const flattensSubtasks = !files.includes("subtasks.json");
      const client = await ctx.client();
      if (values.yes !== true) {
        const [sets, workspace] = await Promise.all([
          client.problems.listTestcaseSets({ id }),
          client.problems.getWorkspace({ id }),
        ]);
        const caseCount = sets.items.reduce((n, s) => n + s.testcases.length, 0);
        const subtasks = flattensSubtasks
          ? `; with no subtasks.json, every test case goes into one subtask "Imported" of weight 1`
          : "; the subtasks come from subtasks.json";
        return confirm(
          ctx,
          values,
          `replace ${String(caseCount)} test cases in ${String(sets.items.length)} subtasks (weights ${sets.items.map((s) => String(s.weight)).join("/") || "-"}), ${String(workspace.files.length)} workspace files and any checker or interactor of ${id} with ${String(files.length)} files from ${root}${subtasks}`,
          {
            pushed: false,
            id,
            replaces: {
              subtasks: sets.items.length,
              testcases: caseCount,
              workspaceFiles: workspace.files.length,
            },
            flattensSubtasks,
            files,
          },
        );
      }
      const zip = new JSZip();
      for (const file of files) zip.file(file, await readFile(path.join(root, file)));
      const body = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
      const result = await client.problems.importBundle({
        params: { id },
        body: new File([body], `problem-${id}.zip`, { type: "application/zip" }),
      });
      ctx.out(
        `Pushed ${String(result.testcaseCount)} test cases and ${String(result.workspaceCount)} workspace files to ${id}.`,
      );
      return { pushed: true, flattensSubtasks, ...result };
    },
  },
  {
    path: ["problems", "testcases", "list"],
    summary: "List subtasks and their test cases",
    usage: "<problem>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const sets = await (await ctx.client()).problems.listTestcaseSets({ id });
      ctx.out(
        table(
          sets.items.flatMap((set) =>
            set.testcases.map((tc) => ({
              subtask: set.id,
              name: set.name,
              weight: set.weight,
              case: tc.id,
              input: tc.inputSize,
              answer: tc.outputSize,
            })),
          ),
          ["subtask", "name", "weight", "case", "input", "answer"],
        ),
      );
      return sets;
    },
  },
  {
    path: ["problems", "testcases", "add"],
    summary: "Add a subtask from --input/--answer pairs or a directory of NAME.in/NAME.out",
    usage:
      "<problem> (--input <file>... --answer <file>... | --from <dir>) [--weight <n>] [--description <text>]",
    positionals: 1,
    options: {
      input: { type: "string", multiple: true, description: "Input file of one test case" },
      answer: {
        type: "string",
        multiple: true,
        description: "Expected output file, paired with the --input in the same position",
      },
      from: {
        type: "string",
        description:
          "Read the cases from a directory of NAME.in with NAME.out or NAME.ans files",
      },
      weight: { type: "string", description: "Subtask weight, 0 to 100000" },
      description: { type: "string", description: "Subtask description" },
    },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const weight = int(values, "weight", { min: 0, max: 100_000 });
      const description = str(values, "description");
      const cases = await caseFiles(ctx, values);
      const result = await (
        await ctx.client()
      ).problems.createTestcaseSet({
        id,
        cases,
        ...(weight === undefined ? {} : { weight }),
        ...(description === undefined ? {} : { description }),
      });
      ctx.out(
        `Added ${result.body.name} (${result.body.id}) with ${String(result.body.caseCount)} cases.`,
      );
      return result.body;
    },
  },
  {
    path: ["problems", "testcases", "update"],
    summary: "Change a subtask's weight or description, or replace one test case's files",
    usage:
      "<problem> (--subtask <subtaskId> [--weight <n>] [--description <text>] | --case <caseId> [--input <file>] [--answer <file>])",
    positionals: 1,
    options: {
      subtask: { type: "string", description: "Subtask id (from `testcases list`)" },
      case: { type: "string", description: "Test case id (from `testcases list`)" },
      weight: { type: "string", description: "With --subtask: new weight, 0 to 100000" },
      description: { type: "string", description: "With --subtask: new description" },
      input: { type: "string", description: "With --case: new input file" },
      answer: { type: "string", description: "With --case: new expected output file" },
    },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const subtaskId = str(values, "subtask");
      const caseId = str(values, "case");
      const weight = int(values, "weight", { min: 0, max: 100_000 });
      const description = str(values, "description");
      const input = str(values, "input");
      const answer = str(values, "answer");
      if (subtaskId !== undefined) {
        if (caseId !== undefined) throw new UsageError("Pass either --subtask or --case.");
        if (input !== undefined || answer !== undefined) {
          throw new UsageError("--input and --answer go with --case, not --subtask.");
        }
        if (weight === undefined && description === undefined) {
          throw new UsageError("Pass --weight and/or --description.");
        }
        const set = await (
          await ctx.client()
        ).problems.updateTestcaseSet({
          id,
          setId: subtaskId,
          ...(weight === undefined ? {} : { weight }),
          ...(description === undefined ? {} : { description }),
        });
        ctx.out(`Updated subtask ${subtaskId}: weight ${String(set.weight)}.`);
        return set;
      }
      if (caseId === undefined)
        throw new UsageError("Pass --subtask <subtaskId> or --case <caseId>.");
      if (weight !== undefined || description !== undefined) {
        throw new UsageError("--weight and --description go with --subtask, not --case.");
      }
      if (input === undefined && answer === undefined) {
        throw new UsageError("Pass --input and/or --answer.");
      }
      const files = {
        ...(input === undefined ? {} : { input: await readText(ctx, input) }),
        ...(answer === undefined ? {} : { output: await readText(ctx, answer) }),
      };
      await (await ctx.client()).problems.updateTestcase({ id, testcaseId: caseId, ...files });
      ctx.out(`Updated test case ${caseId}.`);
      return { id: caseId };
    },
  },
  {
    path: ["problems", "testcases", "remove"],
    summary: "Delete a subtask or one test case (needs --yes)",
    usage: "<problem> (--subtask <subtaskId> | --case <caseId>) --yes",
    positionals: 1,
    options: {
      subtask: { type: "string", description: "Subtask id to delete with all its cases" },
      case: { type: "string", description: "Test case id to delete" },
      yes,
    },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const subtaskId = str(values, "subtask");
      const caseId = str(values, "case");
      if ((subtaskId === undefined) === (caseId === undefined)) {
        throw new UsageError("Pass exactly one of --subtask or --case.");
      }
      const client = await ctx.client();
      const sets = await client.problems.listTestcaseSets({ id });
      const set = sets.items.find(
        (s) => s.id === subtaskId || s.testcases.some((tc) => tc.id === caseId),
      );
      if (!set) throw new CliError("No such subtask or test case.", EXIT.error, "not_found");
      const target =
        caseId === undefined
          ? { kind: "subtask", id: set.id, name: set.name, cases: set.testcases.length }
          : { kind: "testcase", id: caseId, subtask: set.name };
      const preview = confirm(
        ctx,
        values,
        caseId === undefined
          ? `delete ${set.name} (${set.id}) and its ${String(set.testcases.length)} test cases`
          : `delete test case ${caseId} from ${set.name}`,
        { removed: false, target },
      );
      if (preview) return preview;
      if (caseId === undefined) await client.problems.deleteTestcaseSet({ id, setId: set.id });
      else await client.problems.deleteTestcase({ id, testcaseId: caseId });
      ctx.out(`Deleted ${target.kind} ${target.id}.`);
      return { removed: true, target };
    },
  },
  {
    path: ["problems", "testcases", "download"],
    summary: "Download every test case as a zip",
    usage: "<problem> [--out <file>]",
    positionals: 1,
    options: {
      out: {
        type: "string",
        description: "File to save the zip to (default: the server's name)",
      },
    },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const archive = await (await ctx.client()).problems.testcaseArchive({ id });
      const target = await writeOut(
        ctx,
        str(values, "out") ?? archive.body.name,
        new Uint8Array(await archive.body.arrayBuffer()),
      );
      ctx.out(`Saved ${target}.`);
      return { id, file: target, bytes: archive.body.size };
    },
  },
  ...judgeScriptCommands("checker"),
  ...judgeScriptCommands("interactor"),
  {
    path: ["problems", "advanced", "get"],
    summary:
      "Show an Advanced (special_env) problem's images, network, max score and required paths",
    usage: "<problem>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const view = await (await ctx.client()).problems.getAdvancedConfig({ id });
      const { config } = view;
      if (config) {
        ctx.out(
          [
            `run image:      ${config.runImageRef}`,
            `grade image:    ${config.gradeImageRef}`,
            `network:        ${config.networkMode}`,
            `service image:  ${config.serviceImageRef ?? "-"}`,
            `max score:      ${String(config.maxScore)}`,
            `required paths: ${config.requiredPaths.join(", ") || "-"}`,
          ].join("\n"),
        );
      } else {
        ctx.out(
          `No images set. Set them with \`nojv problems advanced set ${id} --run-image <ref> --grade-image <ref>\`.`,
        );
      }
      ctx.out(`allowed registries: ${view.allowedRegistries.join(", ") || "-"}`);
      ctx.out(`registry namespace: ${view.registryNamespace ?? "- (create one on the web)"}`);
      ctx.out(
        view.verified
          ? "verified: an accepted test run covers these images."
          : "verified: no. Publishing needs an accepted test run with these images; start one on the web edit page.",
      );
      return { id, ...view };
    },
  },
  {
    path: ["problems", "advanced", "set"],
    summary:
      "Replace an Advanced (special_env) draft's digest-pinned images, network, max score and required paths",
    usage:
      "<problem> --run-image <ref> --grade-image <ref> [--network none|service] [--service-image <ref>] [--max-score <n>] [--required-path <path>...]",
    positionals: 1,
    options: {
      "run-image": { type: "string", description: "Run image, pinned by digest (…@sha256:…)" },
      "grade-image": {
        type: "string",
        description: "Grade image, pinned by digest (…@sha256:…)",
      },
      network: { type: "string", description: "none (default) or service" },
      "service-image": {
        type: "string",
        description: "With --network service: the service image, pinned by digest",
      },
      "max-score": { type: "string", description: "Highest score, 1 to 100000 (default 100)" },
      "required-path": {
        type: "string",
        multiple: true,
        description: "A path the submission must contain",
      },
    },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const networkMode = oneOf(values, "network", ["none", "service"] as const) ?? "none";
      const serviceImageRef = str(values, "service-image");
      if ((networkMode === "service") !== (serviceImageRef !== undefined)) {
        throw new UsageError("--service-image goes with --network service, and it needs one.");
      }
      const config = {
        runImageRef: required(values, "run-image"),
        gradeImageRef: required(values, "grade-image"),
        networkMode,
        ...(serviceImageRef === undefined ? {} : { serviceImageRef }),
        maxScore: int(values, "max-score", { min: 1, max: 100_000 }) ?? 100,
        requiredPaths: list(values, "required-path") ?? [],
      };
      await (await ctx.client()).problems.setAdvancedConfig({ id, ...config });
      ctx.out(
        `Saved the Advanced configuration of ${id}. Publishing needs an accepted test run with these images; start one on the web edit page.`,
      );
      return { id, ...config };
    },
  },
  {
    path: ["problems", "advanced", "scaffold"],
    summary: "Download the starter bundle for building Advanced (special_env) images",
    usage: "[--out <file>]",
    options: {
      out: {
        type: "string",
        description: "File to save the zip to (default: the server's name)",
      },
    },
    async run(ctx, values) {
      const scaffold = await (await ctx.client()).problems.advancedScaffold();
      const target = await writeOut(
        ctx,
        str(values, "out") ?? scaffold.name,
        new Uint8Array(await scaffold.arrayBuffer()),
      );
      ctx.out(`Saved ${target}.`);
      return { file: target, bytes: scaffold.size };
    },
  },
  {
    path: ["problems", "workspace", "get"],
    summary: "Print the starter workspace as JSON, or save it with --out",
    usage: "<problem> [--out <file>]",
    positionals: 1,
    options: { out: { type: "string", description: "Save the JSON to this file" } },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const workspace = await (await ctx.client()).problems.getWorkspace({ id });
      const out = str(values, "out");
      if (out !== undefined) {
        const target = await writeOut(ctx, out, `${JSON.stringify(workspace, null, 2)}\n`);
        ctx.out(`Saved ${String(workspace.files.length)} workspace files to ${target}.`);
        return { id, file: target };
      }
      ctx.out(JSON.stringify(workspace, null, 2));
      return workspace;
    },
  },
  {
    path: ["problems", "workspace", "set"],
    summary:
      "Replace the starter workspace from a JSON file (the shape `workspace get` prints)",
    usage: "<problem> <file>",
    positionals: 2,
    async run(ctx, _values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const file = arg(positionals, 1, "file");
      const body = (await readJson(ctx, file)) as Omit<SetWorkspace, "id">;
      const result = await (await ctx.client()).problems.setWorkspace({ ...body, id });
      ctx.out(`Saved ${String(result.fileCount)} workspace files.`);
      return { id, ...result };
    },
  },
  {
    path: ["problems", "images", "upload"],
    summary: "Upload an image (or copy one from --url) and print its Markdown link",
    usage: "<problem> (<file> | --url <https-url>)",
    positionals: 2,
    options: { url: { type: "string", description: "Copy the image from this https URL" } },
    async run(ctx, values, positionals) {
      const id = await problemArg(ctx, arg(positionals, 0, "problem"));
      const url = str(values, "url");
      const file = positionals[1];
      if ((url === undefined) === (file === undefined)) {
        throw new UsageError("Pass either an image file or --url.");
      }
      let image: File | undefined;
      if (file !== undefined) {
        const target = path.resolve(ctx.cwd, file);
        const type = {
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".gif": "image/gif",
          ".webp": "image/webp",
        }[path.extname(target).toLowerCase()];
        if (!type) throw new UsageError("Images must be .png, .jpg, .jpeg, .gif or .webp.");
        const bytes = await readText(ctx, target, { bytes: true });
        image = new File([new Uint8Array(bytes)], path.basename(target), { type });
      }
      const result = await (
        await ctx.client()
      ).problems.uploadImage({ id, ...(image ? { image } : { url }) });
      const alt = file ? path.parse(file).name : "image";
      ctx.out(`![${alt}](${result.body.url})`);
      return { id, url: result.body.url };
    },
  },
];
