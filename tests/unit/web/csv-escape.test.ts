import { describe, expect, it } from "vitest";

import { csvEscape } from "#lib/utils/download.js";

describe("csvEscape", () => {
  it("quotes separators and doubles embedded quotes", () => {
    expect(csvEscape('a,"b"')).toBe('"a,""b"""');
    expect(csvEscape("line\nbreak")).toBe('"line\nbreak"');
    expect(csvEscape("plain")).toBe("plain");
  });

  it("neutralizes spreadsheet formulas in text but keeps numbers", () => {
    expect(csvEscape("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvEscape(" @cmd")).toBe("' @cmd");
    expect(csvEscape("-1+1,2")).toBe(`"'-1+1,2"`);
    expect(csvEscape(-5)).toBe("-5");
  });
});
