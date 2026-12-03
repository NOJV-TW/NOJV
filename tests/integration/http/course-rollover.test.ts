import { describe, expect, it, vi } from "vitest";
import { courseDomain } from "@nojv/application";
import { actions } from "../../../apps/web/src/routes/(app)/courses/new/from/[courseId]/+page.server";
import {
  createTestCourse,
  createTestExam,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";
import { callRoute } from "./_harness";

vi.mock("#lib/auth.server.js", () => ({
  getAuth: () => ({
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const userId = headers.get("x-test-user-id");
        if (!userId) return null;
        const { testPrisma } = await import("../../fixtures/factories");
        const user = await testPrisma.user.findUnique({ where: { id: userId } });
        return user
          ? { session: { id: `session-${userId}`, userId, createdAt: new Date() }, user }
          : null;
      },
    },
  }),
}));

async function fixture() {
  const teacher = await createTestUser({ platformRole: "teacher" });
  const course = await createTestCourse({ ownerId: teacher.id });
  await testPrisma.courseMembership.create({
    data: { courseId: course.id, userId: teacher.id, role: "teacher", status: "active" },
  });
  const exam = await createTestExam({
    courseId: course.id,
    startsAt: new Date("2026-03-02T01:00:00Z"),
    dueAt: new Date("2026-03-02T02:30:00Z"),
    endsAt: new Date("2026-03-02T03:00:00Z"),
  });
  const preview = await courseDomain.getCopyCoursePreview(
    {
      userId: teacher.id,
      email: teacher.email,
      displayName: teacher.name,
      username: teacher.username ?? teacher.id,
      platformRole: teacher.platformRole,
    },
    course.id,
  );
  const formData = new FormData();
  for (const [key, value] of Object.entries({
    newTitle: "Next semester",
    academicYear: "115",
    semester: "2",
    sourceStart: "2026-03-02",
    targetStart: "2026-03-09",
    scheduleRevision: preview.scheduleRevision,
    [`adjust:exam:${exam.id}`]: "1",
  }))
    formData.set(key, value);
  function submit(user: typeof teacher = teacher) {
    return callRoute({
      path: `/courses/new/from/${course.id}`,
      params: { courseId: course.id },
      user,
      method: "POST",
      formData,
      headers: { origin: "http://localhost:5173" },
      module: {
        POST: async (event: Parameters<typeof actions.default>[0]) => {
          const failure = await actions.default(event);
          return Response.json(failure.data, { status: failure.status });
        },
      },
    });
  }
  return { exam, course, submit };
}

describe("course rollover form", () => {
  it("redirects to a new term with the reviewed dates and draft activities", async () => {
    const { submit } = await fixture();
    const res = await submit();
    expect(res.status).toBe(303);
    const copy = await testPrisma.course.findFirstOrThrow({
      where: { title: "Next semester" },
      include: { exams: true, memberships: true },
    });
    expect(res.headers.get("location")).toBe(`/courses/${copy.id}`);
    expect(copy).toMatchObject({
      academicYear: 115,
      semester: 2,
      memberships: [{ role: "teacher" }],
      exams: [
        {
          status: "draft",
          startsAt: new Date("2026-03-10T01:00:00Z"),
          dueAt: new Date("2026-03-10T02:30:00Z"),
          endsAt: new Date("2026-03-10T03:00:00Z"),
        },
      ],
    });
  });
  it("rolls back creation if the preview has gone stale", async () => {
    const { exam, submit } = await fixture();
    await testPrisma.exam.update({
      where: { id: exam.id },
      data: { endsAt: new Date("2026-03-02T03:30:00Z") },
    });
    expect((await submit()).status).toBe(409);
    expect(await testPrisma.course.count()).toBe(1);
  });
  it("rejects a direct student POST", async () => {
    const { submit } = await fixture();
    expect((await submit(await createTestUser())).status).toBe(403);
    expect(await testPrisma.course.count()).toBe(1);
  });
});
