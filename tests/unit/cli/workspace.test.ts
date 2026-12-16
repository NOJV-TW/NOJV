import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commands } from "../../../packages/cli/src/commands";
import {
  findWorkspace,
  insideWorkspace,
  readWorkspaceFile,
  safeJoin,
} from "../../../packages/cli/src/lib/workspace";
import { StubContext } from "./stub-context";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "nojv-cli-workspace-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("insideWorkspace", () => {
  const root = path.resolve("/tmp/root");

  it.each([
    ["src/main.cpp", path.join(root, "src", "main.cpp")],
    ["a/../b", path.join(root, "b")],
    ["../a", null],
    ["/abs", null],
    ["a/../../b", null],
    ["../root-evil/x", null],
    [path.join(`${root}-evil`, "x"), null],
    [".", null],
    ["", null],
  ])("resolves %j to %j", (relative, expected) => {
    expect(insideWorkspace(root, relative)).toBe(expected);
  });

  it("refuses to write or read outside the root", async () => {
    expect(() => safeJoin(root, "../a")).toThrow(
      expect.objectContaining({ code: "unsafe_path", exitCode: 1 }),
    );
    expect(safeJoin(root, "testcases/1/input.txt")).toBe(
      path.join(root, "testcases", "1", "input.txt"),
    );
    await expect(readWorkspaceFile(dir, "../secret")).rejects.toMatchObject({
      code: "source_outside_workspace",
      exitCode: 2,
    });
  });
});

describe("findWorkspace", () => {
  const marker = (root: string) => path.join(root, ".nojv", "workspace.json");

  it("finds the nearest workspace above the start directory", async () => {
    const nested = path.join(dir, "ws", "src", "deep");
    await mkdir(nested, { recursive: true });
    await mkdir(path.dirname(marker(path.join(dir, "ws"))), { recursive: true });
    await writeFile(marker(path.join(dir, "ws")), JSON.stringify({ version: 1, title: "A" }));
    await expect(findWorkspace(nested)).resolves.toMatchObject({
      root: path.join(dir, "ws"),
      workspace: { title: "A" },
    });
  });

  it.each(["{not json", JSON.stringify({ version: 2 })])(
    "reports a corrupt workspace file %j instead of searching further up",
    async (content) => {
      await mkdir(path.dirname(marker(dir)), { recursive: true });
      await writeFile(marker(dir), content);
      await expect(findWorkspace(dir)).rejects.toMatchObject({
        code: "workspace_invalid",
        exitCode: 2,
      });
    },
  );
});

function run(
  name: string,
  positionals: string[],
  stub: unknown,
  values: Record<string, string> = {},
) {
  const command = commands.find((c) => c.path.join(" ") === name);
  if (!command) throw new Error(`no command ${name}`);
  return command.run(new StubContext(dir, stub), values, positionals);
}

async function zipOf(entries: Record<string, string>): Promise<Blob> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) zip.file(name, content);
  return new Blob([await zip.generateAsync({ type: "arraybuffer" })]);
}

describe("problems pull", () => {
  const client = (bundle: Blob) => ({ problems: { exportBundle: async () => bundle } });

  it("keeps ../ entries inside the target directory", async () => {
    const bundle = await zipOf({
      "testcases/1/input.txt": "1 2",
      "../evil.txt": "x",
      "a/../../b.txt": "y",
    });
    const result = (await run("problems pull", ["p1"], client(bundle), {
      out: "pulled",
    })) as { dir: string; files: string[] };
    expect(result.dir).toBe(path.join(dir, "pulled"));
    expect(result.files.sort()).toEqual(["b.txt", "evil.txt", "testcases/1/input.txt"]);
    expect((await readdir(dir)).sort()).toEqual(["pulled"]);
    expect(existsSync(path.join(dir, "pulled", "evil.txt"))).toBe(true);
  });

  it("refuses an absolute entry and writes nothing outside the target", async () => {
    const outside = path.join(dir, "outside.txt");
    const bundle = await zipOf({ [outside]: "x" });
    await expect(
      run("problems pull", ["p1"], client(bundle), { out: "pulled" }),
    ).rejects.toMatchObject({ code: "unsafe_path", exitCode: 1 });
    expect(existsSync(outside)).toBe(false);
  });

  it("writes nothing when a later entry is unsafe", async () => {
    const bundle = await zipOf({
      "testcases/1/input.txt": "1 2",
      [path.join(dir, "outside.txt")]: "x",
    });
    await expect(
      run("problems pull", ["p1"], client(bundle), { out: "pulled" }),
    ).rejects.toMatchObject({ code: "unsafe_path" });
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("source downloads with server-supplied paths", () => {
  it("refuses a submission file that escapes --out", async () => {
    const stub = {
      submissions: {
        source: async () => ({ files: [{ path: "../escape.c", content: "x" }] }),
      },
    };
    await expect(run("submissions source", ["s1"], stub, { out: "src" })).rejects.toMatchObject(
      { code: "unsafe_path" },
    );
    expect(existsSync(path.join(dir, "escape.c"))).toBe(false);
  });

  it("refuses a plagiarism source file that escapes --out/<user>", async () => {
    const stub = {
      assignments: {
        get: async () => ({
          courseId: "c1",
          problems: [{ problemId: "p1", letter: "A", displayId: null }],
        }),
      },
      plagiarism: {
        source: async () => ({
          submissionId: "s1",
          files: [{ path: "../../escape.c", content: "x" }],
        }),
      },
    };
    await expect(
      run("plagiarism compare", ["u1", "u2", "p1"], stub, {
        assignment: "a1",
        out: "diff",
      }),
    ).rejects.toMatchObject({ code: "unsafe_path" });
    expect(existsSync(path.join(dir, "escape.c"))).toBe(false);
  });
});

const assignment = {
  id: "a1",
  courseId: "c1",
  title: "Lab",
  problems: [{ problemId: "p1", letter: "A", displayId: 7 }],
};

function problem(fields: Record<string, unknown> = {}) {
  return {
    id: "p1",
    displayId: 7,
    title: "Shell lab",
    type: "special_env",
    judgeType: "standard",
    statement: "Do it.",
    inputFormat: "",
    outputFormat: "",
    interactionFormat: "",
    timeLimitMs: 1000,
    memoryLimitMb: 256,
    samples: [],
    allowedLanguages: [],
    workspaceFiles: [],
    starterByLanguage: {},
    compare: { caseSensitive: true, floatTolerance: null },
    advancedRequiredPaths: ["main.py", "lib/"],
    ...fields,
  };
}

describe("letters with --assignment", () => {
  it("resolves a letter in the given assignment like the slash form", async () => {
    const get = async (input: { id: string; assignmentId?: string }) => {
      expect(input).toEqual({ id: "p1", assignmentId: "a1" });
      return problem({ type: "standard", advancedRequiredPaths: [] });
    };
    const stub = { assignments: { get: async () => assignment }, problems: { get } };
    await expect(
      run("problems show", ["a"], stub, { assignment: "a1" }),
    ).resolves.toMatchObject({ id: "p1" });
    await expect(run("problems show", ["a1/A"], stub)).resolves.toMatchObject({ id: "p1" });
    await expect(run("problems show", ["B"], stub, { assignment: "a1" })).rejects.toMatchObject(
      {
        exitCode: 2,
      },
    );
  });
});

describe("Advanced problems", () => {
  const stub = (create = async (_input: unknown) => ({ body: { submissionId: "s1" } })) => ({
    assignments: { get: async () => assignment },
    problems: { get: async () => problem() },
    submissions: { create },
  });

  it("opens a workspace with the required paths and the language they imply", async () => {
    const result = (await run("open", ["A"], stub(), { assignment: "a1", out: "ws" })) as {
      workspace: Record<string, unknown>;
    };
    expect(result.workspace).toMatchObject({
      language: "python",
      sourceFile: "main.py",
      requiredPaths: ["main.py", "lib/"],
      context: { type: "assignment", assessmentId: "a1", courseId: "c1" },
    });
    expect(existsSync(path.join(dir, "ws", "main.py"))).toBe(true);
    expect(existsSync(path.join(dir, "ws", "lib"))).toBe(true);
  });

  it("submits every required file and refuses a file argument", async () => {
    const calls: unknown[] = [];
    const client = stub(async (input: unknown) => {
      calls.push(input);
      return { body: { submissionId: "s1" } };
    });
    await run("open", ["A"], client, { assignment: "a1", out: "ws" });
    const ws = path.join(dir, "ws");
    await writeFile(path.join(ws, "main.py"), "print(1)\n");
    await writeFile(path.join(ws, "lib", "util.py"), "X = 1\n");
    const submit = commands.find((c) => c.path.join(" ") === "submit");
    if (!submit) throw new Error("no submit command");
    await submit.run(new StubContext(ws, client), { "no-wait": true }, []);
    expect(calls).toEqual([
      {
        context: { type: "assignment", assessmentId: "a1", courseId: "c1" },
        problemId: "p1",
        language: "python",
        sourceFiles: [
          { path: "main.py", content: "print(1)\n" },
          { path: "lib/util.py", content: "X = 1\n" },
        ],
      },
    ]);
    await expect(
      submit.run(new StubContext(ws, client), { "no-wait": true }, ["main.py"]),
    ).rejects.toMatchObject({ exitCode: 2 });
  });
});
