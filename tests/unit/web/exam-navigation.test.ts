import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BeforeNavigate } from "$app/navigation";
import { recordExamNavigationAttempt } from "#lib/utils/exam-navigation.js";

beforeEach(() => vi.stubGlobal("location", { origin: "http://localhost" }));
afterEach(() => vi.unstubAllGlobals());

function navigation(routeId: string, shallow = false): BeforeNavigate {
  return {
    shallow,
    to: { route: { id: routeId }, params: { examId: "exam-1" } },
  } as BeforeNavigate;
}

describe("exam navigation audit", () => {
  it.each(["/(app)/exams/[examId]", "/(app)/exams/[examId]/problems/[problemId]"])(
    "records navigation to %s",
    async (route) => {
      const request = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
      vi.stubGlobal("fetch", request);
      recordExamNavigationAttempt(navigation(route));
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      const sent = request.mock.calls[0]![0] as Request;
      expect(sent.url).toBe("http://localhost/api/exams/exam-1/entry-attempt");
      expect(sent.method).toBe("POST");
      expect(sent.headers.get("x-requested-with")).toBe("fetch");
    },
  );
  it("ignores shallow changes and other routes", () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    recordExamNavigationAttempt(navigation("/(app)/exams/[examId]", true));
    recordExamNavigationAttempt(navigation("/(app)/dashboard"));
    expect(request).not.toHaveBeenCalled();
  });
  it("does not retry a failed audit request", async () => {
    const request = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", request);
    recordExamNavigationAttempt(navigation("/(app)/exams/[examId]"));
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve));
    expect(request).toHaveBeenCalledTimes(1);
  });
});
