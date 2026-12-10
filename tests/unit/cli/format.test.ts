import { describe, expect, it } from "vitest";

import { table } from "../../../packages/cli/src/lib/format";

describe("table", () => {
  it("aligns columns by display width when cells hold CJK text", () => {
    expect(
      table(
        [
          { title: "作業一", n: 1 },
          { title: "hw", n: 22 },
          { title: "ｆｕｌｌ", n: null },
        ],
        ["title", "n"],
      ).split("\n"),
    ).toEqual(["TITLE     N", "作業一    1", "hw        22", "ｆｕｌｌ  -"]);
  });

  it("sizes columns by the display width of CJK headers", () => {
    expect(
      table([{ hw: 100, total: 100 }], ["hw", "total"], { hw: "作業一" }).split("\n"),
    ).toEqual(["作業一  TOTAL", "100     100"]);
  });

  it("flattens whitespace, stringifies objects and reports an empty list", () => {
    expect(table([{ a: "x\n  y", b: { k: 1 } }], ["a", "b"]).split("\n")).toEqual([
      "A    B",
      'x y  {"k":1}',
    ]);
    expect(table([], ["a"])).toBe("(none)");
  });
});
