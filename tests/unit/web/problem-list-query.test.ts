import { describe, expect, it } from "vitest";

import { problemListQuerySchema } from "@nojv/core/api";

import { parseProblemListQuery } from "#lib/server/shared/problem-list-query.js";

const parse = (query: string) =>
  parseProblemListQuery(new URL(`http://localhost/problems?${query}`));

describe("parseProblemListQuery", () => {
  it("drops values the problems.list contract rejects, so later pages match page one", () => {
    const longQuery = "a".repeat(201);
    const longTags = "b".repeat(501);
    const page = parse(`q=${longQuery}&tags=${longTags}&sort=newest&status=bogus`);
    expect(page).toMatchObject({
      q: undefined,
      tags: undefined,
      sort: "asc",
      status: undefined,
    });
    expect(problemListQuerySchema.shape.q.safeParse(longQuery).success).toBe(false);
    expect(problemListQuerySchema.shape.tags.safeParse(longTags).success).toBe(false);
  });

  it("keeps accepted values", () => {
    expect(parse("q=%20sum%20&tags=Math,Greedy&sort=desc&status=solved")).toMatchObject({
      q: "sum",
      tags: ["Math", "Greedy"],
      sort: "desc",
      status: "solved",
    });
  });
});
