import { describe, expect, it } from "vitest";

import {
  isAllowedPathForExam,
  isExamEntryAttempt,
  isExamForbiddenApiRequest,
  resolveExamGateDenial,
  type ActiveExamContext,
} from "#lib/server/exam-lock.js";

function makeCtx(overrides: Partial<ActiveExamContext> = {}): ActiveExamContext {
  return {
    session: {
      id: "session-1",
      examId: "exam-1",
      userId: "user-1",
      startedAt: new Date("2026-04-14T00:00:00Z"),
      ipPin: null,
    },
    exam: {
      id: "exam-1",
      courseId: "course-1",
      title: "Midterm",
    },
    course: {
      id: "course-1",
    },
    ...overrides,
  };
}

describe("isAllowedPathForExam", () => {
  const ctx = makeCtx();

  describe("allow list", () => {
    it("allows every /api/* path (submissions, release, clarifications, etc.)", () => {
      expect(isAllowedPathForExam("/api/clarifications", ctx)).toBe(true);
      expect(isAllowedPathForExam("/api/exam-sessions/exam-1/release", ctx)).toBe(true);
      expect(isAllowedPathForExam("/api/submissions", ctx)).toBe(true);
      expect(isAllowedPathForExam("/api/", ctx)).toBe(true);
    });

    it("allows the exact exam landing path", () => {
      expect(isAllowedPathForExam("/exams/exam-1", ctx)).toBe(true);
    });

    it("allows nested routes under the exam's own subtree", () => {
      expect(isAllowedPathForExam("/exams/exam-1/problems/0", ctx)).toBe(true);
      expect(isAllowedPathForExam("/exams/exam-1/problems/3", ctx)).toBe(true);
      expect(isAllowedPathForExam("/exams/exam-1/summary", ctx)).toBe(true);
    });

    it("allows /signin and /signout so session recovery is possible", () => {
      expect(isAllowedPathForExam("/signin", ctx)).toBe(true);
      expect(isAllowedPathForExam("/signin/", ctx)).toBe(true);
      expect(isAllowedPathForExam("/signin/email", ctx)).toBe(true);
      expect(isAllowedPathForExam("/signout", ctx)).toBe(true);
      expect(isAllowedPathForExam("/signout/", ctx)).toBe(true);
    });
  });

  describe("deny list", () => {
    it("denies unrelated top-level pages", () => {
      expect(isAllowedPathForExam("/", ctx)).toBe(false);
      expect(isAllowedPathForExam("/dashboard", ctx)).toBe(false);
      expect(isAllowedPathForExam("/problems", ctx)).toBe(false);
      expect(isAllowedPathForExam("/contests", ctx)).toBe(false);
    });

    it("denies OTHER exams", () => {
      expect(isAllowedPathForExam("/exams/exam-2", ctx)).toBe(false);
      expect(isAllowedPathForExam("/exams/exam-2/problems/0", ctx)).toBe(false);
    });

    it("denies the parent course tree", () => {
      expect(isAllowedPathForExam("/courses/course-1", ctx)).toBe(false);
      expect(isAllowedPathForExam("/courses/course-1/assignments", ctx)).toBe(false);
    });

    it("denies paths that merely share a prefix with the exam path", () => {
      expect(isAllowedPathForExam("/exams/exam-10", ctx)).toBe(false);
      expect(isAllowedPathForExam("/exams/exam-10/problems/0", ctx)).toBe(false);
    });

    it("denies /signup — only /signin is an escape hatch", () => {
      expect(isAllowedPathForExam("/signup", ctx)).toBe(false);
    });
  });
});

describe("isExamForbiddenApiRequest", () => {
  it("blocks cross-event contest APIs (scoreboard leak)", () => {
    expect(isExamForbiddenApiRequest("/api/contests/c1/scoreboard", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/contests/c1/scoreboard/chart", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/contests/c1", "POST")).toBe(true);
  });

  it("blocks post APIs (covert channel during exams)", () => {
    expect(isExamForbiddenApiRequest("/api/posts/p1", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/posts/p1/comments", "POST")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/posts/p1/votes", "POST")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/posts/p1/reports", "POST")).toBe(true);
  });

  it("blocks comment APIs (covert channel during exams)", () => {
    expect(isExamForbiddenApiRequest("/api/comments/c1", "DELETE")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/comments/c1/reports", "POST")).toBe(true);
  });

  it("blocks the per-problem posts API without touching other problems APIs", () => {
    expect(isExamForbiddenApiRequest("/api/problems/prob-1/posts", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/problems/prob-1/posts/extra", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/problems/prob-1/bundle", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/problems/prob-1/testcases", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/problems/prob-1/posts-lookalike", "GET")).toBe(
      false,
    );
    expect(isExamForbiddenApiRequest("/api/problems/advanced-scaffold", "POST")).toBe(false);
  });

  it("blocks the CLI read APIs that would leak course data during an exam", () => {
    expect(isExamForbiddenApiRequest("/api/problems/p1", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/courses", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/courses/c1", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/assignments", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/upcoming", "GET")).toBe(true);
    expect(isExamForbiddenApiRequest("/api/coursesx", "GET")).toBe(false);
  });

  it("allows the /api endpoints the exam UI legitimately uses", () => {
    expect(isExamForbiddenApiRequest("/api/submissions", "POST")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/submissions/s1", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/events/stream", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/clarifications", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/exam-sessions/exam-1/release", "POST")).toBe(false);
    expect(isExamForbiddenApiRequest("/api/notifications", "GET")).toBe(false);
  });

  it("does not match non-/api paths that merely contain 'contests' or 'posts'", () => {
    expect(isExamForbiddenApiRequest("/contests/c1/scoreboard", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/problems/p1/posts", "GET")).toBe(false);
    expect(isExamForbiddenApiRequest("/posts/p1", "GET")).toBe(false);
  });
});

describe("resolveExamGateDenial", () => {
  it("allows when the verdict is ok", () => {
    expect(resolveExamGateDenial({ ok: true }, "/api/submissions")).toBeNull();
    expect(resolveExamGateDenial({ ok: true }, "/exams/exam-1")).toBeNull();
  });

  it("blocks IP failures on every surface (page + api)", () => {
    for (const reason of ["ip_whitelist", "ip_binding"] as const) {
      expect(resolveExamGateDenial({ ok: false, reason }, "/api/submissions")).toEqual({
        scope: "all",
        status: 403,
        code: "exam_ip_blocked",
      });
      expect(resolveExamGateDenial({ ok: false, reason }, "/exams/exam-1")).toEqual({
        scope: "all",
        status: 403,
        code: "exam_ip_blocked",
      });
    }
  });

  it("blocks authorization failures on /api only, leaving pages to the exam shell", () => {
    for (const reason of [
      "not_enrolled",
      "course_archived",
      "not_published",
      "not_found",
    ] as const) {
      expect(resolveExamGateDenial({ ok: false, reason }, "/api/clarifications")).toEqual({
        scope: "api",
        status: 403,
        code: `exam_${reason}`,
      });
      expect(resolveExamGateDenial({ ok: false, reason }, "/exams/exam-1")).toBeNull();
    }
  });

  it("blocks pre-start APIs while leaving the overview countdown accessible", () => {
    expect(
      resolveExamGateDenial({ ok: false, reason: "not_started" }, "/api/submissions"),
    ).toEqual({
      scope: "api",
      status: 403,
      code: "exam_not_started",
    });
    expect(
      resolveExamGateDenial({ ok: false, reason: "not_started" }, "/exams/exam-1"),
    ).toBeNull();
  });

  it("lets ended sessions reach cleanup; writes enforce their own time gate", () => {
    expect(
      resolveExamGateDenial({ ok: false, reason: "ended" }, "/api/submissions"),
    ).toBeNull();
  });
});

describe("isExamEntryAttempt", () => {
  it.each([
    ["/exams/exam-1", "GET", false, true],
    ["/zh-TW/exams/exam-1/problems/p1", "GET", false, true],
    ["/exams/exam-1", "GET", true, false],
    ["/exams/exam-1?/startExam", "POST", false, true],
    ["/exams/exam-1?/releaseSession", "POST", false, false],
    ["/api/exams/exam-1/entry-attempt", "POST", false, true],
    ["/api/notifications/stream", "GET", false, false],
    ["/exams/exam-10", "GET", false, false],
    ["/dashboard", "GET", false, false],
  ])("classifies %s %s (data=%s)", (path, method, isDataRequest, expected) => {
    const url = new URL(path, "http://localhost");
    expect(
      isExamEntryAttempt(
        {
          request: new Request(url, { method, headers: { "sec-fetch-user": "?1" } }),
          url,
          isDataRequest,
          isSubRequest: false,
        },
        "exam-1",
      ),
    ).toBe(expected);
  });
  it("excludes document prefetch and internal requests", () => {
    const url = new URL("http://localhost/exams/exam-1");
    const event = {
      url,
      request: new Request(url, { headers: { "sec-purpose": "prefetch" } }),
      isDataRequest: false,
      isSubRequest: false,
    };
    expect(isExamEntryAttempt(event, "exam-1")).toBe(false);
    expect(isExamEntryAttempt({ ...event, request: new Request(url) }, "exam-1")).toBe(false);
    expect(
      isExamEntryAttempt({ ...event, request: new Request(url), isSubRequest: true }, "exam-1"),
    ).toBe(false);
  });
});
