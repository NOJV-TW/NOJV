import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  languageForFile,
  readBundleDirectory,
  selectCase,
  workspaceCases,
} from "../../../packages/cli/src/judge/cases";

let dir: string;

async function put(file: string, content: string) {
  await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await writeFile(path.join(dir, file), content);
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "nojv-cli-cases-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("workspace cases", () => {
  it("numbers the samples first, then tests/*.in in natural order with optional .out", async () => {
    await put("tests/10.in", "10\n");
    await put("tests/10.out", "ten\n");
    await put("tests/2.in", "2\n");
    await put("tests/2.out", "two\n");
    await put("tests/edge.in", "e\n");
    await put("tests/notes.txt", "ignored");

    const cases = await workspaceCases(dir, [{ input: "1 2\n", output: "3\n" }]);

    expect(cases).toEqual([
      { index: 1, name: "sample 1", input: "1 2\n", expected: "3\n" },
      { index: 2, name: "tests/2", input: "2\n", expected: "two\n" },
      { index: 3, name: "tests/10", input: "10\n", expected: "ten\n" },
      { index: 4, name: "tests/edge", input: "e\n", expected: undefined },
    ]);
  });

  it("works without a tests directory", async () => {
    expect(await workspaceCases(dir, [])).toEqual([]);
  });

  it("selects one case by its 1-based number and rejects numbers out of range", () => {
    const cases = [
      { index: 1, name: "a", input: "" },
      { index: 2, name: "b", input: "" },
    ];
    expect(selectCase(cases, undefined)).toBe(cases);
    expect(selectCase(cases, "2")).toEqual([cases[1]]);
    expect(() => selectCase(cases, "3")).toThrow("--case must be between 1 and 2.");
    expect(() => selectCase(cases, "1.5")).toThrow();
  });
});

describe("problem bundle directory", () => {
  it("reads the exported bundle layout plus reference solutions", async () => {
    await put("testcases/10/input.txt", "in10");
    await put("testcases/10/answer.txt", "out10");
    await put("testcases/2/input.txt", "in2");
    await put("testcases/3/input.txt", "");
    await put("testcases/3/answer.txt", "empty input");
    await put("testcases/4/answer.txt", "no input");
    await put("testcases/notes/input.txt", "ignored");
    await put("checker.py", "accept()");
    await put("workspace/main.cpp", "starter");
    await put("solutions/main.cpp", "int main(){}");
    await put("solutions/alt.py", "print()");
    await put("solutions/README.md", "ignored");

    const bundle = await readBundleDirectory(dir, []);

    expect(bundle.cases).toEqual([
      { index: 1, name: "testcases/2", input: "in2", expected: undefined },
      { index: 2, name: "testcases/3", input: "", expected: "empty input" },
      { index: 3, name: "testcases/10", input: "in10", expected: "out10" },
    ]);
    expect(bundle.checker).toEqual({
      file: "checker.py",
      language: "python",
      source: "accept()",
    });
    expect(bundle.interactor).toBeNull();
    expect(bundle.solutions.map((s) => [s.file, s.language])).toEqual([
      [path.join("solutions", "alt.py"), "python"],
      [path.join("solutions", "main.cpp"), "cpp"],
    ]);
  });

  it("uses --solution files instead of solutions/ when given", async () => {
    await put("testcases/0/input.txt", "1");
    await put("solutions/main.cpp", "ignored");
    await put("ref.rs", "fn main(){}");

    const bundle = await readBundleDirectory(dir, [path.join(dir, "ref.rs")]);

    expect(bundle.solutions).toEqual([
      { file: path.join(dir, "ref.rs"), language: "rust", source: "fn main(){}" },
    ]);
  });

  it("detects a C++ interactor", async () => {
    await put("testcases/0/input.txt", "1");
    await put("interactor.cpp", "int main(){}");

    const bundle = await readBundleDirectory(dir, []);

    expect(bundle.interactor).toEqual({
      file: "interactor.cpp",
      language: "cpp",
      source: "int main(){}",
    });
  });

  it("fails clearly without test cases or with an unknown solution language", async () => {
    await expect(readBundleDirectory(dir, [])).rejects.toThrow(/No test cases/);
    await put("testcases/0/input.txt", "1");
    await put("sol.txt", "x");
    await expect(readBundleDirectory(dir, [path.join(dir, "sol.txt")])).rejects.toThrow(
      /Cannot tell the language/,
    );
  });

  it("maps file extensions to languages", () => {
    expect(languageForFile("a.cc")).toBe("cpp");
    expect(languageForFile("Main.java")).toBe("java");
    expect(languageForFile("x.mjs")).toBe("javascript");
    expect(languageForFile("x.TS")).toBe("typescript");
    expect(languageForFile("x.txt")).toBeNull();
  });
});
