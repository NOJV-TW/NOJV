import { expect, it, vi } from "vitest";

const { findMany, findForPlagiarism, getSources, readSources } = vi.hoisted(() => ({
  findMany: vi.fn(),
  findForPlagiarism: vi.fn(),
  getSources: vi.fn(),
  readSources: vi.fn(),
}));
vi.mock("@nojv/db", () => ({
  assessmentRepo: {},
  contestRepo: {},
  examRepo: {},
  plagiarismRepo: {},
  plagiarismTriggerLogRepo: {},
  runTransaction: vi.fn(),
  submissionRepo: { findMany, findForPlagiarism },
}));
vi.mock("../../../packages/application/src/submission/details", () => ({
  getSubmissionSources: getSources,
  readSubmissionSources: readSources,
}));

import {
  getPlagiarismSourceCode,
  listSubmissionsForCheck,
} from "../../../packages/application/src/plagiarism/queries";

it("returns the ID of the submission whose sources are shown", async () => {
  const files = [{ path: "main.cpp", content: "int main() {}" }];
  findMany.mockResolvedValue([{ id: "submission-123" }]);
  getSources.mockResolvedValue(files);
  await expect(
    getPlagiarismSourceCode({ type: "contest", id: "contest-1" }, "u1", "p1"),
  ).resolves.toEqual({ submissionId: "submission-123", files });
  expect(getSources).toHaveBeenCalledWith("submission-123");
  findMany.mockResolvedValue([]);
  await expect(
    getPlagiarismSourceCode({ type: "contest", id: "contest-1" }, "u1", "p1"),
  ).resolves.toBeNull();
});

it("loads only the first accepted row per user and problem from its stored pointer", async () => {
  const row = (id: string, userId: string, problemId: string, score: number) => ({
    id,
    userId,
    problemId,
    score,
    language: "cpp",
    sourceStorage: { key: id },
  });
  findForPlagiarism.mockResolvedValue([
    row("s1", "u1", "p1", 100),
    row("s2", "u2", "p1", 100),
    row("s3", "u1", "p1", 100),
    row("s4", "u1", "p2", 100),
  ]);
  readSources.mockResolvedValue([{ path: "main.cpp", content: "int main() {}" }]);
  getSources.mockClear();

  const result = await listSubmissionsForCheck({ type: "contest", id: "contest-1" });

  expect(result.map((s) => s.id)).toEqual(["s1", "s2", "s4"]);
  expect(readSources.mock.calls.map(([pointer]) => pointer)).toEqual([
    { key: "s1" },
    { key: "s2" },
    { key: "s4" },
  ]);
  expect(getSources).not.toHaveBeenCalled();
});
