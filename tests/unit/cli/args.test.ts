import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  arg,
  attemptReset,
  csv,
  int,
  languages,
  latePenalty,
  nothingToChange,
  num,
  oneOf,
  problemSpecs,
  required,
  textFrom,
  time,
} from "../../../packages/cli/src/lib/args";
import { CliError, UsageError } from "../../../packages/cli/src/lib/errors";
import { StubContext } from "./stub-context";

describe("int and num", () => {
  it("parses in-range values and leaves an absent flag undefined", () => {
    expect(int({ n: "42" }, "n")).toBe(42);
    expect(int({ n: "-3" }, "n", { min: -5 })).toBe(-3);
    expect(int({}, "n")).toBeUndefined();
    expect(num({ min: "12.5" }, "min", { min: 0, max: 100 })).toBe(12.5);
  });

  it.each([
    [{ n: "abc" }, {}, "--n must be an integer, got abc."],
    [{ n: "" }, {}, "--n must be an integer, got ."],
    [{ n: "1.5" }, {}, "--n must be an integer, got 1.5."],
    [{ n: "0" }, { min: 1 }, "--n must be an integer of at least 1, got 0."],
    [{ n: "101" }, { max: 100 }, "--n must be an integer of at most 100, got 101."],
    [{ n: "7" }, { min: 1, max: 3 }, "--n must be an integer from 1 to 3, got 7."],
  ])("rejects %o with bounds %o", (values, bounds, message) => {
    expect(() => int(values, "n", bounds)).toThrow(new UsageError(message));
  });

  it("rejects a non-number and an out-of-range number for num", () => {
    expect(() => num({ min: "x" }, "min")).toThrow("--min must be a number, got x.");
    expect(() => num({ min: "Infinity" }, "min")).toThrow(UsageError);
    expect(() => num({ min: "100.5" }, "min", { min: 0, max: 100 })).toThrow(
      "--min must be a number from 0 to 100, got 100.5.",
    );
  });
});

describe("oneOf", () => {
  it("returns the matching value and rejects others with the allowed list", () => {
    const allowed = ["easy", "medium", "hard"] as const;
    expect(oneOf({ d: "medium" }, "d", allowed)).toBe("medium");
    expect(oneOf({}, "d", allowed)).toBeUndefined();
    expect(() => oneOf({ d: "Hard" }, "d", allowed)).toThrow(
      "--d must be one of easy, medium, hard.",
    );
    expect(() => oneOf({ d: "constructor" }, "d", allowed)).toThrow(UsageError);
  });
});

describe("time", () => {
  const local = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();

  it("reads a date-only value as local midnight, or 23:59 with endOfDay", () => {
    expect(time({ due: "2026-12-17" }, "due")).toBe(local(2026, 11, 17, 0, 0));
    expect(time({ due: "2026-12-17" }, "due", { endOfDay: true })).toBe(
      local(2026, 11, 17, 23, 59),
    );
  });

  it("reads a local date and time with a space or a T", () => {
    expect(time({ due: "2026-12-17 08:30" }, "due")).toBe(local(2026, 11, 17, 8, 30));
    expect(time({ due: "2026-12-17T08:30" }, "due", { endOfDay: true })).toBe(
      local(2026, 11, 17, 8, 30),
    );
    expect(time({ due: " 2026-12-17 08:30:15 " }, "due")).toBe(
      new Date(2026, 11, 17, 8, 30, 15).toISOString(),
    );
  });

  it("honours an explicit offset or Z", () => {
    expect(time({ due: "2026-12-17T23:59+08:00" }, "due")).toBe("2026-12-17T15:59:00.000Z");
    expect(time({ due: "2026-12-17T23:59Z" }, "due")).toBe("2026-12-17T23:59:00.000Z");
  });

  it.each(["2026-02-31", "2026-13-01", "2026-12-17 25:00", "tomorrow", "17/12/2026", ""])(
    "rejects %j with an example",
    (raw) => {
      expect(() => time({ due: raw }, "due")).toThrow(/^--due must be a local time like/);
    },
  );

  it("leaves an absent flag undefined", () => {
    expect(time({}, "due")).toBeUndefined();
  });
});

describe("csv and languages", () => {
  it("splits, trims and drops empty items", () => {
    expect(csv({ tags: " dp, graph,,greedy " }, "tags")).toEqual(["dp", "graph", "greedy"]);
    expect(csv({}, "tags")).toBeUndefined();
  });

  it("accepts supported languages and names the bad one", () => {
    expect(languages({ languages: "c,cpp, python" })).toEqual(["c", "cpp", "python"]);
    expect(languages({ lang: "rust" }, "lang")).toEqual(["rust"]);
    expect(() => languages({ languages: "cpp,cobol" })).toThrow(
      /^--languages: unknown language cobol\. Use /,
    );
  });
});

describe("problemSpecs", () => {
  it("reads repeated --problem values with optional whole-number points", () => {
    expect(problemSpecs({ problem: ["p1", "p2:30", "hw/A:0"] })).toEqual([
      { ref: "p1" },
      { ref: "p2", points: 30 },
      { ref: "hw/A", points: 0 },
    ]);
    expect(problemSpecs({})).toBeUndefined();
  });

  it.each(["p1:", "p1:-5", "p1:2.5", ":10", "p1:ten"])("rejects %j", (spec) => {
    expect(() => problemSpecs({ problem: [spec] })).toThrow(
      `--problem takes <problem>[:<points>] with whole-number points, got ${spec}.`,
    );
  });

  it("enforces a minimum when the caller passes one", () => {
    expect(problemSpecs({ problem: ["p1:1"] }, 1)).toEqual([{ ref: "p1", points: 1 }]);
    expect(() => problemSpecs({ problem: ["p1:0"] }, 1)).toThrow(
      "--problem takes <problem>[:<points>] with whole-number points of at least 1, got p1:0.",
    );
  });
});

describe("required and arg", () => {
  it("returns a present value and rejects a missing or empty one", () => {
    expect(required({ title: "Hi" }, "title")).toBe("Hi");
    expect(() => required({}, "title")).toThrow(new UsageError("Missing --title."));
    expect(() => required({ title: "" }, "title")).toThrow("Missing --title.");
  });

  it("applies a reader before checking presence", () => {
    expect(required({ year: "115" }, "year", int)).toBe(115);
    expect(() => required({}, "year", int)).toThrow("Missing --year.");
    expect(() => required({ year: "x" }, "year", int)).toThrow("--year must be an integer");
    expect(
      required({ due: "2026-12-17" }, "due", (v, n) => time(v, n, { endOfDay: true })),
    ).toBe(new Date(2026, 11, 17, 23, 59).toISOString());
  });

  it("names a missing positional", () => {
    expect(arg(["a", "b"], 1, "post")).toBe("b");
    expect(() => arg(["a"], 1, "post")).toThrow(new UsageError("Missing <post>."));
  });
});

describe("latePenalty and attemptReset", () => {
  it("reads none, flat and daily penalties within 0-100", () => {
    expect(latePenalty({})).toBeUndefined();
    expect(latePenalty({ "late-penalty": "none" })).toBeNull();
    expect(latePenalty({ "late-penalty": "flat:20" })).toEqual({
      type: "flat_late_penalty",
      penaltyPct: 20,
    });
    expect(latePenalty({ "late-penalty": "daily:2.5" })).toEqual({
      type: "daily_late_penalty",
      perDayPct: 2.5,
    });
    for (const raw of ["flat:101", "weekly:5", "flat"]) {
      expect(() => latePenalty({ "late-penalty": raw })).toThrow(UsageError);
    }
  });

  it("reads HH:MM as minutes after midnight", () => {
    expect(attemptReset({ "attempt-reset": "00:00" })).toBe(0);
    expect(attemptReset({ "attempt-reset": "23:59" })).toBe(1439);
    expect(() => attemptReset({ "attempt-reset": "24:00" })).toThrow(UsageError);
    expect(() => attemptReset({ "attempt-reset": "9:00" })).toThrow(UsageError);
  });
});

describe("nothingToChange", () => {
  it("passes a patch with a value through and rejects an empty one", () => {
    expect(nothingToChange({ title: "x", body: undefined })).toEqual({
      title: "x",
      body: undefined,
    });
    expect(nothingToChange({ expiresAt: null })).toEqual({ expiresAt: null });
    expect(() => nothingToChange({ title: undefined })).toThrow("Nothing to change.");
  });
});

describe("textFrom", () => {
  const names = { text: "body", file: "body-file" };

  it("reads inline text or a file and rejects both or a missing file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "nojv-cli-args-"));
    try {
      const ctx = new StubContext(dir);
      await writeFile(path.join(dir, "body.md"), "from file");
      await expect(textFrom(ctx, { body: "inline" }, names)).resolves.toBe("inline");
      await expect(textFrom(ctx, { "body-file": "body.md" }, names)).resolves.toBe("from file");
      await expect(textFrom(ctx, {}, names)).resolves.toBeUndefined();
      await expect(textFrom(ctx, { body: "x", "body-file": "body.md" }, names)).rejects.toThrow(
        "Pass either --body or --body-file, not both.",
      );
      const missing = textFrom(ctx, { "body-file": "nope.md" }, names);
      await expect(missing).rejects.toBeInstanceOf(CliError);
      await expect(missing).rejects.toMatchObject({ code: "file_missing", exitCode: 2 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
