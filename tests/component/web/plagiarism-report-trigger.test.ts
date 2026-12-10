// @vitest-environment jsdom

import { mount, tick, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import { m } from "#lib/paraglide/messages.js";
import Report from "#lib/components/features/plagiarism/AssignmentPlagiarismReport.svelte";

vi.mock("#lib/components/primitives/ui/button/index.js", async () => ({
  Button: (await import("./fixtures/component-button.svelte")).default,
  LinkButton: (await import("./fixtures/component-button.svelte")).default,
}));

it("starts an exam check, shows the pending state and polls the completed report", async () => {
  vi.useFakeTimers();
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}, { status: 202 }))
    .mockResolvedValueOnce(
      Response.json({ items: [{ status: "completed", pairs: [] }], nextCursor: null }),
    );
  vi.stubGlobal("fetch", fetchMock);
  const target = document.createElement("div");
  const component = mount(Report, {
    target,
    props: {
      report: null,
      students: [],
      problems: [],
      diffContext: { type: "exam", id: "exam1" },
    },
  });
  try {
    expect(target.textContent).toContain(m.plagiarism_examNotRun());
    target.querySelector("button")!.click();
    await vi.advanceTimersByTimeAsync(0);
    await tick();
    expect(target.textContent).toContain(m.assignmentDetail_plagStatusPending());
    const request = fetchMock.mock.calls[0]![0] as Request;
    expect(new URL(request.url).pathname).toBe("/api/plagiarism/exam1/reports");
    expect(request.method).toBe("POST");
    expect(await request.clone().json()).toEqual({ contextType: "exam" });
    await vi.advanceTimersByTimeAsync(2000);
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(target.textContent).toContain(m.assignmentDetail_plagTotal());
  } finally {
    await unmount(component);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("shows the final report on an open exam tab without starting a second check", async () => {
  vi.useFakeTimers();
  const deadline = Date.now();
  const fetchMock = vi.fn().mockResolvedValue(
    Response.json({
      items: [
        {
          status: "completed",
          triggeredAt: new Date(deadline).toISOString(),
          pairs: [],
        },
      ],
      nextCursor: null,
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const target = document.createElement("div");
  const component = mount(Report, {
    target,
    props: {
      report: null,
      students: [],
      problems: [],
      closedExamAt: deadline,
      diffContext: { type: "exam", id: "exam1" },
    },
  });
  try {
    await tick();
    await vi.advanceTimersByTimeAsync(15000);
    await tick();
    expect(target.textContent).toContain(m.assignmentDetail_plagTotal());
    await vi.advanceTimersByTimeAsync(15000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0]![0] as Request).method).not.toBe("POST");
  } finally {
    await unmount(component);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
