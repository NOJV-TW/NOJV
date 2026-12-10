import { describe, expect, it } from "vitest";

import { problemDomain } from "@nojv/application";

import { createTestProblem, createTestUser } from "../../fixtures/factories";

describe("setBookmark", () => {
  it("adds and removes a bookmark idempotently", async () => {
    const user = await createTestUser();
    const problem = await createTestProblem();

    expect(await problemDomain.isBookmarked(user.id, problem.id)).toBe(false);

    const first = await problemDomain.setBookmark(user.id, problem.id, true);
    await problemDomain.setBookmark(user.id, problem.id, true);
    expect(first).toEqual({ bookmarked: true });
    expect(await problemDomain.isBookmarked(user.id, problem.id)).toBe(true);

    const second = await problemDomain.setBookmark(user.id, problem.id, false);
    expect(second).toEqual({ bookmarked: false });
    expect(await problemDomain.isBookmarked(user.id, problem.id)).toBe(false);
  });

  it("throws NotFoundError for an unknown problem", async () => {
    const user = await createTestUser();
    await expect(problemDomain.setBookmark(user.id, "does-not-exist", true)).rejects.toThrow();
  });
});
