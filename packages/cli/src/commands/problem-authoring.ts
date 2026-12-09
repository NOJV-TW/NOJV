import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import JSZip from "jszip";

import type { Command, Context, Values } from "../lib/command";
import { CliError, EXIT, UsageError } from "../lib/errors";
import { table } from "../lib/format";

const BUNDLE_MARKER = path.join(".nojv", "bundle.json");
const BUNDLE_ENTRY =
  /^(testcases\/\d+\/(input|answer)\.txt|workspace\/.+|(checker|interactor)\.(cpp|py))$/;

function str(values: Values, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

function list(values: Values, name: string): string[] {
  const value = values[name];
  return Array.isArray(value) ? value : [];
}

function arg(positionals: string[], index: number, name: string): string {
  const value = positionals[index];
  if (!value) throw new UsageError(`Missing <${name}>.`);
  return value;
}

function int(values: Values, name: string): number | undefined {
  const raw = str(values, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new UsageError(`--${name} must be an integer.`);
  return n;
}

async function readText(ctx: Context, file: string): Promise<string> {
  const target = path.resolve(ctx.cwd, file);
  try {
    return await readFile(target, "utf8");
  } catch {
    throw new CliError(`Cannot read ${target}.`, EXIT.usage, "file_missing");
  }
}

async function writeOut(
  ctx: Context,
  file: string,
  data: string | Uint8Array,
): Promise<string> {
  const target = path.resolve(ctx.cwd, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
  return target;
}

function scriptLanguage(file: string, flag: string | undefined): "python" | "cpp" {
  const language = flag ?? { ".py": "python", ".cpp": "cpp", ".cc": "cpp" }[path.extname(file)];
  if (language !== "python" && language !== "cpp") {
    throw new UsageError("Pass --language python or --language cpp.");
  }
  return language;
}

const editOptions = {
  title: { type: "string" },
  "statement-file": { type: "string" },
  "input-format-file": { type: "string" },
  "output-format-file": { type: "string" },
  "interaction-format-file": { type: "string" },
  difficulty: { type: "string" },
  tags: { type: "string" },
  "time-limit": { type: "string" },
  "memory-limit": { type: "string" },
  "samples-file": { type: "string" },
  visibility: { type: "string" },
  "admin-may-publish": { type: "string" },
  judge: { type: "string" },
  "case-insensitive": { type: "boolean" },
  "float-tolerance": { type: "string" },
} as const;

const editUsage =
  "[--title <text>] [--statement-file <md>] [--input-format-file <md>] [--output-format-file <md>] [--interaction-format-file <md>] [--difficulty easy|medium|hard] [--tags a,b] [--time-limit <ms>] [--memory-limit <mb>] [--samples-file <json>] [--visibility private|public] [--admin-may-publish true|false] [--judge standard [--case-insensitive] [--float-tolerance <x>]]";

type Update = Parameters<Awaited<ReturnType<Context["client"]>>["problems"]["update"]>[0];

async function buildUpdate(ctx: Context, values: Values): Promise<Omit<Update, "id">> {
  const update: Record<string, unknown> = {};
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
    if (file !== undefined) update[field] = await readText(ctx, file);
  }
  const difficulty = str(values, "difficulty");
  if (difficulty !== undefined) update.difficulty = difficulty;
  const tags = str(values, "tags");
  if (tags !== undefined) {
    update.tags = tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }
  const timeLimitMs = int(values, "time-limit");
  if (timeLimitMs !== undefined) update.timeLimitMs = timeLimitMs;
  const memoryLimitMb = int(values, "memory-limit");
  if (memoryLimitMb !== undefined) update.memoryLimitMb = memoryLimitMb;
  const samples = str(values, "samples-file");
  if (samples !== undefined) {
    try {
      update.samples = JSON.parse(await readText(ctx, samples)) as unknown;
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new UsageError(`${samples} is not valid JSON.`);
    }
  }
  const visibility = str(values, "visibility");
  if (visibility !== undefined) update.visibility = visibility;
  const consent = str(values, "admin-may-publish");
  if (consent !== undefined) {
    if (consent !== "true" && consent !== "false") {
      throw new UsageError("--admin-may-publish must be true or false.");
    }
    update.adminMayPublish = consent === "true";
  }
  return update;
}

async function applyJudge(ctx: Context, id: string, values: Values): Promise<boolean> {
  const judge = str(values, "judge");
  if (judge === undefined) {
    if (values["case-insensitive"] || str(values, "float-tolerance") !== undefined) {
      throw new UsageError("--case-insensitive and --float-tolerance need --judge standard.");
    }
    return false;
  }
  if (judge !== "standard") {
    throw new UsageError(
      "Use `nojv problems checker set` or `nojv problems interactor set` for checker or interactive judging.",
    );
  }
  const tolerance = str(values, "float-tolerance");
  await (
    await ctx.client()
  ).problems.setJudgeConfig({
    id,
    judgeConfig: {
      type: "standard",
      compare: {
        caseSensitive: values["case-insensitive"] !== true,
        floatTolerance: tolerance === undefined ? null : Number(tolerance),
      },
    },
  });
  return true;
}

async function applyEdits(ctx: Context, id: string, values: Values) {
  const update = await buildUpdate(ctx, values);
  const client = await ctx.client();
  const result =
    Object.keys(update).length > 0 ? await client.problems.update({ id, ...update }) : { id };
  const judgeChanged = await applyJudge(ctx, result.id, values);
  return { id: result.id, fields: Object.keys(update), judgeChanged };
}

async function listFiles(root: string, dir = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, dir), { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(root, rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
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

function safeJoin(root: string, entry: string): string {
  const target = path.resolve(root, entry);
  if (!target.startsWith(root + path.sep)) {
    throw new CliError(
      `Refusing to write outside ${root}: ${entry}`,
      EXIT.error,
      "unsafe_path",
    );
  }
  return target;
}

async function caseFiles(ctx: Context, values: Values) {
  const inputs = list(values, "input");
  const outputs = list(values, "output");
  const dir = str(values, "dir");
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
      outputs.push(path.join(dir, answer));
    }
  }
  if (inputs.length === 0) throw new UsageError("Pass --input/--output pairs or --dir.");
  if (inputs.length !== outputs.length) {
    throw new UsageError("Every --input needs a matching --output.");
  }
  return Promise.all(
    inputs.map(async (input, i) => ({
      input: await readText(ctx, input),
      output: await readText(ctx, outputs[i] ?? ""),
    })),
  );
}

function judgeScriptCommands(role: "checker" | "interactor"): Command[] {
  return [
    {
      path: ["problems", role, "set"],
      summary: `Upload the ${role} script (switches the problem to ${role === "checker" ? "checker" : "interactive"} judging)`,
      usage: "<problem> <file> [--language python|cpp]",
      options: { language: { type: "string" } },
      async run(ctx, values, positionals) {
        const id = arg(positionals, 0, "problem");
        const file = arg(positionals, 1, "file");
        const language = scriptLanguage(file, str(values, "language"));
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
      summary: `Print the ${role} script, or save it with --output`,
      usage: "<problem> [--output <file>]",
      options: { output: { type: "string" } },
      async run(ctx, values, positionals) {
        const id = arg(positionals, 0, "problem");
        const client = await ctx.client();
        const script = await (role === "checker"
          ? client.problems.getChecker({ id })
          : client.problems.getInteractor({ id }));
        const output = str(values, "output");
        if (output !== undefined) {
          const target = await writeOut(ctx, output, script.content);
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
    summary: "Create a draft problem, optionally setting its fields",
    usage: `[--advanced] ${editUsage}`,
    options: { advanced: { type: "boolean" }, ...editOptions },
    async run(ctx, values) {
      const client = await ctx.client();
      const created = await client.problems.create({
        mode: values.advanced ? "advanced" : "standard",
      });
      const id = created.body.id;
      const edited = await applyEdits(ctx, id, values);
      ctx.out(`Created draft problem ${id}. Edit it with \`nojv problems edit ${id}\`.`);
      return { id, mode: created.body.mode, fields: edited.fields };
    },
  },
  {
    path: ["problems", "edit"],
    summary: "Change a problem's metadata, statement, limits, samples, tags or visibility",
    usage: `<problem> ${editUsage}`,
    options: editOptions,
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
      const edited = await applyEdits(ctx, id, values);
      if (edited.fields.length === 0 && !edited.judgeChanged) {
        throw new UsageError("Nothing to change. Pass at least one field flag.");
      }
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
    options: { yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
      const client = await ctx.client();
      const problem = await client.problems.get({ id });
      const target = { id, title: problem.title, status: problem.status };
      if (values.yes !== true) {
        ctx.out(
          `Would delete ${problem.status} problem ${id} "${problem.title}". Re-run with --yes.`,
        );
        return { deleted: false, problem: target };
      }
      await client.problems.delete({ id });
      ctx.out(`Deleted problem ${id}.`);
      return { deleted: true, problem: target };
    },
  },
  {
    path: ["problems", "publish"],
    summary: "Publish a draft; --public publishes a public copy of a private problem",
    usage: "<problem> [--public]",
    options: { public: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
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
    path: ["problems", "fork"],
    summary: "Copy a published public problem into a new private draft",
    usage: "<problem>",
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "problem");
      const result = await (await ctx.client()).problems.fork({ id });
      ctx.out(`Forked ${id} into draft ${result.body.id}.`);
      return { id: result.body.id, source: id };
    },
  },
  {
    path: ["problems", "pull"],
    summary: "Download the problem bundle and unpack it into a directory",
    usage: "<problem> [dir]",
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "problem");
      const root = path.resolve(ctx.cwd, positionals[1] ?? `problem-${id}`);
      const bundle = await (await ctx.client()).problems.exportBundle({ id });
      const zip = await JSZip.loadAsync(await bundle.arrayBuffer());
      const files: string[] = [];
      for (const entry of Object.values(zip.files)) {
        if (entry.dir) continue;
        const target = safeJoin(root, entry.name);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, await entry.async("uint8array"));
        files.push(entry.name);
      }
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
      "Replace a problem's test cases, workspace, checker and interactor from a directory (needs --yes)",
    usage: "[dir] [--problem <id>] --yes",
    options: { problem: { type: "string" }, yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const root = path.resolve(ctx.cwd, positionals[0] ?? ".");
      const id = str(values, "problem") ?? (await readBundleMarker(root));
      if (!id) {
        throw new UsageError(
          `No problem id: pass --problem or run \`nojv problems pull\` first.`,
        );
      }
      const files = (await listFiles(root)).filter((f) => BUNDLE_ENTRY.test(f));
      if (files.length === 0) throw new UsageError(`${root} has no bundle files.`);
      const client = await ctx.client();
      if (values.yes !== true) {
        const [sets, workspace] = await Promise.all([
          client.problems.listTestcaseSets({ id }),
          client.problems.getWorkspace({ id }),
        ]);
        const caseCount = sets.items.reduce((n, s) => n + s.testcases.length, 0);
        ctx.out(
          `Would replace ${String(caseCount)} test cases in ${String(sets.items.length)} subtasks, ${String(workspace.files.length)} workspace files and any checker or interactor of ${id} with ${String(files.length)} files from ${root}. Re-run with --yes.`,
        );
        return {
          pushed: false,
          id,
          replaces: {
            subtasks: sets.items.length,
            testcases: caseCount,
            workspaceFiles: workspace.files.length,
          },
          files,
        };
      }
      const zip = new JSZip();
      for (const file of files) zip.file(file, await readFile(path.join(root, file)));
      const body = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
      const result = await client.problems.importBundle({
        params: { id },
        body: new File([body], `problem-${id}.zip`, { type: "application/zip" }),
      });
      ctx.out(
        `Pushed ${String(result.testcaseCount)} test cases and ${String(result.workspaceCount)} workspace files to ${id}.`,
      );
      return { pushed: true, ...result };
    },
  },
  {
    path: ["problems", "testcases", "list"],
    summary: "List subtasks and their test cases",
    usage: "<problem>",
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "problem");
      const sets = await (await ctx.client()).problems.listTestcaseSets({ id });
      ctx.out(
        table(
          sets.items.flatMap((set) =>
            set.testcases.map((tc) => ({
              subtask: set.name,
              set: set.id,
              weight: set.weight,
              case: tc.id,
              input: tc.inputSize,
              output: tc.outputSize,
            })),
          ),
          ["subtask", "set", "weight", "case", "input", "output"],
        ),
      );
      return sets;
    },
  },
  {
    path: ["problems", "testcases", "add"],
    summary: "Add a subtask from --input/--output pairs or a directory of NAME.in/NAME.out",
    usage:
      "<problem> (--input <file> --output <file>)... | --dir <dir> [--weight <n>] [--description <text>]",
    options: {
      input: { type: "string", multiple: true },
      output: { type: "string", multiple: true },
      dir: { type: "string" },
      weight: { type: "string" },
      description: { type: "string" },
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
      const cases = await caseFiles(ctx, values);
      const weight = int(values, "weight");
      const description = str(values, "description");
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
    summary: "Change a subtask's weight or description, or replace one test case",
    usage:
      "<problem> (--set <id> [--weight <n>] [--description <text>] | --case <id> [--input <file>] [--output <file>])",
    options: {
      set: { type: "string" },
      case: { type: "string" },
      weight: { type: "string" },
      description: { type: "string" },
      input: { type: "string" },
      output: { type: "string" },
    },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
      const client = await ctx.client();
      const setId = str(values, "set");
      const caseId = str(values, "case");
      if ((setId === undefined) === (caseId === undefined)) {
        throw new UsageError("Pass exactly one of --set or --case.");
      }
      if (setId !== undefined) {
        const weight = int(values, "weight");
        const description = str(values, "description");
        const set = await client.problems.updateTestcaseSet({
          id,
          setId,
          ...(weight === undefined ? {} : { weight }),
          ...(description === undefined ? {} : { description }),
        });
        ctx.out(`Updated subtask ${setId}: weight ${String(set.weight)}.`);
        return set;
      }
      const input = str(values, "input");
      const output = str(values, "output");
      if (input === undefined && output === undefined) {
        throw new UsageError("Pass --input and/or --output.");
      }
      await client.problems.updateTestcase({
        id,
        testcaseId: caseId ?? "",
        ...(input === undefined ? {} : { input: await readText(ctx, input) }),
        ...(output === undefined ? {} : { output: await readText(ctx, output) }),
      });
      ctx.out(`Updated test case ${caseId ?? ""}.`);
      return { id: caseId };
    },
  },
  {
    path: ["problems", "testcases", "remove"],
    summary: "Delete a subtask or one test case (needs --yes)",
    usage: "<problem> (--set <id> | --case <id>) --yes",
    options: { set: { type: "string" }, case: { type: "string" }, yes: { type: "boolean" } },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
      const setId = str(values, "set");
      const caseId = str(values, "case");
      if ((setId === undefined) === (caseId === undefined)) {
        throw new UsageError("Pass exactly one of --set or --case.");
      }
      const client = await ctx.client();
      const sets = await client.problems.listTestcaseSets({ id });
      const set = sets.items.find(
        (s) => s.id === setId || s.testcases.some((tc) => tc.id === caseId),
      );
      if (!set) throw new CliError("No such subtask or test case.", EXIT.error, "not_found");
      const target =
        setId !== undefined
          ? { kind: "subtask", id: set.id, name: set.name, cases: set.testcases.length }
          : { kind: "testcase", id: caseId, subtask: set.name };
      if (values.yes !== true) {
        ctx.out(
          setId !== undefined
            ? `Would delete ${set.name} (${set.id}) and its ${String(set.testcases.length)} test cases. Re-run with --yes.`
            : `Would delete test case ${caseId ?? ""} from ${set.name}. Re-run with --yes.`,
        );
        return { removed: false, target };
      }
      if (setId !== undefined) await client.problems.deleteTestcaseSet({ id, setId });
      else await client.problems.deleteTestcase({ id, testcaseId: caseId ?? "" });
      ctx.out(`Deleted ${target.kind} ${target.id ?? ""}.`);
      return { removed: true, target };
    },
  },
  {
    path: ["problems", "testcases", "download"],
    summary: "Download every test case as a zip",
    usage: "<problem> [file]",
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "problem");
      const archive = await (await ctx.client()).problems.testcaseArchive({ id });
      const target = await writeOut(
        ctx,
        positionals[1] ?? archive.body.name,
        new Uint8Array(await archive.body.arrayBuffer()),
      );
      ctx.out(`Saved ${target}.`);
      return { id, file: target, bytes: archive.body.size };
    },
  },
  ...judgeScriptCommands("checker"),
  ...judgeScriptCommands("interactor"),
  {
    path: ["problems", "workspace", "get"],
    summary: "Print the starter workspace as JSON, or save it with --output",
    usage: "<problem> [--output <file>]",
    options: { output: { type: "string" } },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
      const workspace = await (await ctx.client()).problems.getWorkspace({ id });
      const output = str(values, "output");
      if (output !== undefined) {
        const target = await writeOut(ctx, output, `${JSON.stringify(workspace, null, 2)}\n`);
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
    async run(ctx, _values, positionals) {
      const id = arg(positionals, 0, "problem");
      const file = arg(positionals, 1, "file");
      let body: unknown;
      try {
        body = JSON.parse(await readText(ctx, file));
      } catch (error) {
        if (error instanceof CliError) throw error;
        throw new UsageError(`${file} is not valid JSON.`);
      }
      type SetWorkspace = Parameters<
        Awaited<ReturnType<Context["client"]>>["problems"]["setWorkspace"]
      >[0];
      const result = await (
        await ctx.client()
      ).problems.setWorkspace({ ...(body as Omit<SetWorkspace, "id">), id });
      ctx.out(`Saved ${String(result.fileCount)} workspace files.`);
      return { id, ...result };
    },
  },
  {
    path: ["problems", "images", "upload"],
    summary: "Upload an image (or copy one from --url) and print its Markdown link",
    usage: "<problem> (<file> | --url <https-url>)",
    options: { url: { type: "string" } },
    async run(ctx, values, positionals) {
      const id = arg(positionals, 0, "problem");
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
        let bytes: Buffer;
        try {
          bytes = await readFile(target);
        } catch {
          throw new CliError(`Cannot read ${target}.`, EXIT.usage, "file_missing");
        }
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
