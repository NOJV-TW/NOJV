import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { apiOperations } from "@nojv/core/api";

import { isExamForbiddenApiRequest } from "#lib/server/exam-lock.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, "../../../apps/web/src/routes/api");

type ExamClassification = "exam-safe" | "exam-confined" | "exam-scoped";

const REVIEWED_GET_ROUTES: Record<string, ExamClassification> = {
  "/api/admin/healthz": "exam-safe",
  "/api/api-token-access": "exam-safe",
  "/api/auth/[...path]": "exam-safe",
  "/api/assignments": "exam-confined",
  "/api/assignments/[assignmentId]": "exam-confined",
  "/api/assignments/[assignmentId]/matrix": "exam-confined",
  "/api/clarifications": "exam-safe",
  "/api/clarifications/[id]": "exam-safe",
  "/api/courses": "exam-confined",
  "/api/courses/[courseId]": "exam-confined",
  "/api/courses/[courseId]/analytics": "exam-confined",
  "/api/courses/[courseId]/announcements": "exam-confined",
  "/api/courses/[courseId]/grades": "exam-confined",
  "/api/courses/[courseId]/grades.csv": "exam-confined",
  "/api/courses/[courseId]/members": "exam-confined",
  "/api/courses/[courseId]/problems": "exam-confined",
  "/api/courses/[courseId]/rollover": "exam-confined",
  "/api/drafts": "exam-scoped",
  "/api/contests": "exam-confined",
  "/api/contests/[id]": "exam-confined",
  "/api/contests/[id]/scoreboard": "exam-confined",
  "/api/contests/[id]/upsolve": "exam-confined",
  "/api/events/stream": "exam-safe",
  "/api/exams": "exam-confined",
  "/api/exams/[examId]": "exam-safe",
  "/api/exams/[examId]/candidates": "exam-safe",
  "/api/exams/[examId]/ip-violations": "exam-safe",
  "/api/exams/[examId]/results": "exam-safe",
  "/api/feedback": "exam-safe",
  "/api/images/proxy": "exam-safe",
  "/api/livez": "exam-safe",
  "/api/notifications": "exam-safe",
  "/api/me": "exam-safe",
  "/api/openapi.json": "exam-safe",
  "/api/overrides": "exam-safe",
  "/api/plagiarism/[contextId]/reports": "exam-safe",
  "/api/plagiarism/[contextId]/sources/[userId]/[problemId]": "exam-safe",
  "/api/posts/[id]": "exam-confined",
  "/api/posts/[id]/comments": "exam-confined",
  "/api/problems": "exam-safe",
  "/api/problems/[id]": "exam-confined",
  "/api/problems/[id]/advanced-config": "exam-safe",
  "/api/problems/[id]/bundle": "exam-safe",
  "/api/problems/[id]/checker": "exam-safe",
  "/api/problems/[id]/interactor": "exam-safe",
  "/api/problems/[id]/judge-program": "exam-scoped",
  "/api/problems/[problemId]/posts": "exam-confined",
  "/api/problems/[id]/testcase-archive": "exam-safe",
  "/api/problems/[id]/testcase-sets": "exam-safe",
  "/api/problems/[id]/testcases/[testcaseId]": "exam-safe",
  "/api/problems/[id]/workspace": "exam-safe",
  "/api/problems/advanced-scaffold": "exam-safe",
  "/api/problems/editable": "exam-confined",
  "/api/release": "exam-safe",
  "/api/registry/token": "exam-safe",
  "/api/rejudges": "exam-confined",
  "/api/rejudges/[workflowId]": "exam-confined",
  "/api/readyz": "exam-safe",
  "/api/storage/avatars/[userId]/[filename]": "exam-safe",
  "/api/storage/problem-images/[problemId]/[filename]": "exam-safe",
  "/api/storage/user-content-images/[userId]/[filename]": "exam-safe",
  "/api/submissions/export": "exam-confined",
  "/api/submissions": "exam-scoped",
  "/api/submissions/history": "exam-scoped",
  "/api/submissions/pending": "exam-scoped",
  "/api/submissions/status": "exam-scoped",
  "/api/submissions/[id]": "exam-scoped",
  "/api/submissions/[id]/source": "exam-scoped",
  "/api/upcoming": "exam-confined",
};

function serverDirToUrl(dir: string): string {
  const rel = path.relative(apiRoot, dir).split(path.sep).join("/");
  return rel === "" ? "/api" : `/api/${rel}`;
}

function getServerRoutes(): string[] {
  const routes: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name === "+server.ts") {
        const source = readFileSync(full, "utf8");
        if (/export\s+(?:const|async function|function)\s+GET\b/.test(source)) {
          routes.push(serverDirToUrl(dir));
        }
      }
    }
  };
  walk(apiRoot);
  for (const op of apiOperations) {
    if (op.method === "GET") routes.push(op.path.replace(/\{([^}]+)\}/g, "[$1]"));
  }
  return [...new Set(routes)].sort();
}

describe("every data-returning GET API route is a reviewed exam-confinement decision", () => {
  const liveRoutes = getServerRoutes();

  it("the exam page-lock gate allow-lists ALL /api/ paths, so each new GET route must be classified exam-safe or exam-confined before it can ship", () => {
    const unreviewed = liveRoutes.filter((route) => !(route in REVIEWED_GET_ROUTES));
    expect(
      unreviewed,
      `New GET +server.ts route(s) are not classified in REVIEWED_GET_ROUTES. ` +
        `A human must mark each "exam-safe" (no exam data leak) or "exam-confined" ` +
        `(must be blocked during exams, like the contest scoreboard): ${unreviewed.join(", ")}`,
    ).toEqual([]);
  });

  it("the allow-list does not list GET routes that no longer exist", () => {
    const live = new Set(liveRoutes);
    const stale = Object.keys(REVIEWED_GET_ROUTES).filter((route) => !live.has(route));
    expect(
      stale,
      `Remove deleted routes from REVIEWED_GET_ROUTES: ${stale.join(", ")}`,
    ).toEqual([]);
  });

  it("every exam-confined route is actually blocked by the request gate", () => {
    const confined = Object.entries(REVIEWED_GET_ROUTES)
      .filter(([, classification]) => classification === "exam-confined")
      .map(([route]) => route.replace(/\[[^\]]+\]/g, "x1"));
    expect(confined.length).toBeGreaterThan(0);
    const unblocked = confined.filter((route) => !isExamForbiddenApiRequest(route, "GET"));
    expect(
      unblocked,
      `Route(s) classified "exam-confined" but not blocked by isExamForbiddenApiRequest — ` +
        `extend the gate in apps/web/src/lib/server/exam-lock.ts: ${unblocked.join(", ")}`,
    ).toEqual([]);
  });

  it("only permits reviewed submission methods while an exam is active", () => {
    expect(isExamForbiddenApiRequest("/api/submissions", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/submissions/history", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/submissions/sub_1", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/submissions/sub_1/source", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/submissions", "POST")).toBe(false);
    for (const method of ["HEAD", "OPTIONS", "PUT", "PATCH", "DELETE"]) {
      expect(isExamForbiddenApiRequest("/api/submissions", method)).toBe(true);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(isExamForbiddenApiRequest("/api/submissions/sub_1", method)).toBe(true);
      expect(isExamForbiddenApiRequest("/api/submissions/sub_1/source", method)).toBe(true);
    }
    expect(isExamForbiddenApiRequest("/api/submissions/sub_1/unreviewed", "GET")).toBe(true);
  });

  it("denies rejudges in both forms, as the old per-submission route was", () => {
    expect(isExamForbiddenApiRequest("/api/rejudges", "POST")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/rejudges/wf_1", "GET")).toBe(true);
  });

  it("confines only the exam list root, not the active exam's own routes", () => {
    expect(isExamForbiddenApiRequest("/api/exams", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/exams/exam_1/entry-attempt", "POST")).toBe(false);
  });
});
