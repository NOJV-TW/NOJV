import { describe, expect, it } from "vitest";

import { buildGradebookCsv } from "@nojv/core";

describe("buildGradebookCsv", () => {
  it("neutralizes spreadsheet formulas in student-controlled text", () => {
    const csv = buildGradebookCsv({
      columns: [
        {
          contextType: "assessment",
          contextId: "a1",
          contextTitle: "=HW,1",
          problems: [{ problemId: "p1", ordinal: 1, maxScore: 100 }],
        },
      ],
      rows: [
        {
          name: '=HYPERLINK("http://x")',
          username: "@bob",
          cells: { "assessment:a1:p1": 50 },
          total: 50,
        },
      ],
      maxTotal: 100,
    });
    const lines = csv.split("\n");
    expect(lines[0]).toContain(`"'=HW,1"`);
    expect(lines[3]).toBe(`"'=HYPERLINK(""http://x"")",'@bob,50,50`);
  });
});
