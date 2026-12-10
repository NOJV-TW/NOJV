import { parseArgs } from "node:util";

import { describe, expect, it, vi } from "vitest";

import { apiTokenDomain, plagiarismDomain } from "@nojv/application";

import {
  createTestContest,
  createTestCourse,
  createTestProblem,
  createTestSubmission,
  createTestUser,
  testPrisma,
} from "../../fixtures/factories";
import { callRoute } from "./_harness";
import { Context, type Command } from "../../../packages/cli/src/lib/command";
import { plagiarismCommands } from "../../../packages/cli/src/commands/plagiarism";
import { postCommands } from "../../../packages/cli/src/commands/posts";
import { createClient } from "../../../packages/cli/src/lib/client";

vi.setConfig({ testTimeout: 60_000 });

const dispatch = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../packages/application/src/plagiarism/dispatch", () => ({
  dispatchPlagiarismCheck: dispatch,
}));

vi.mock("#lib/auth.server.js", () => ({
  getAuth: () => ({
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const userId = headers.get("x-test-user-id");
        if (!userId) return null;
        const { testPrisma } = await import("../../fixtures/factories");
        const user = await testPrisma.user.findUnique({ where: { id: userId } });
        return user
          ? { session: { id: "cli-posts-session", createdAt: new Date(), userId }, user }
          : null;
      },
    },
  }),
}));

const catchAll = await import("../../../apps/web/src/routes/api/[...rest]/+server");

async function signIn(platformRole: "student" | "teacher" = "student") {
  const user = await createTestUser({ platformRole });
  const { token } = await apiTokenDomain.createApiToken({
    expiresInDays: 30,
    name: "integration",
    userId: user.id,
  });
  return { user, token };
}

type Signed = Awaited<ReturnType<typeof signIn>>;

function call(
  who: Signed,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return callRoute({
    path,
    module: catchAll,
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${who.token}`, "x-nojv-client": "cli/0.1.0" },
    ...(init.body === undefined ? {} : { body: init.body }),
  });
}

async function json(res: Response) {
  return (await res.json()) as Record<string, unknown>;
}

describe("nojv posts over a CLI credential", () => {
  it("runs a discussion from creation to deletion", async () => {
    const problem = await createTestProblem();
    const author = await signIn();
    const reader = await signIn();

    const created = await call(author, `/api/problems/${problem.id}/posts`, {
      method: "POST",
      body: { type: "discussion", title: "Hint", content: "Think about prefix sums." },
    });
    expect(created.status).toBe(201);
    const post = await json(created);
    expect(created.headers.get("location")).toBe(`/api/posts/${String(post.id)}`);
    expect(post).toMatchObject({
      type: "discussion",
      problemId: problem.id,
      title: "Hint",
      authorId: author.user.id,
      author: { username: author.user.username },
      voteScore: 0,
      viewerVote: 0,
    });
    const postId = String(post.id);

    const list = await call(reader, `/api/problems/${problem.id}/posts?type=discussion`);
    expect(list.status).toBe(200);
    const listed = await json(list);
    expect(listed).toMatchObject({ totalCount: 1, nextCursor: null });
    expect(listed.items).toEqual([
      expect.objectContaining({ id: postId, commentCount: 0, title: "Hint" }),
    ]);
    expect((listed.items as Record<string, unknown>[])[0]).not.toHaveProperty("content");

    const edited = await call(author, `/api/posts/${postId}`, {
      method: "PATCH",
      body: { title: "Hint (edited)" },
    });
    expect(edited.status).toBe(200);
    await expect(edited.json()).resolves.toMatchObject({
      title: "Hint (edited)",
      content: "Think about prefix sums.",
    });
    const foreignEdit = await call(reader, `/api/posts/${postId}`, {
      method: "PATCH",
      body: { title: "Hijacked" },
    });
    expect(foreignEdit.status).toBe(403);

    const vote = await call(reader, `/api/posts/${postId}/vote`, {
      method: "PUT",
      body: { value: 1 },
    });
    expect(vote.status).toBe(200);
    await expect(vote.json()).resolves.toEqual({ voteScore: 1, viewerVote: 1 });
    const selfVote = await call(author, `/api/posts/${postId}/vote`, {
      method: "PUT",
      body: { value: 1 },
    });
    expect(selfVote.status).toBe(403);
    const read = await call(reader, `/api/posts/${postId}`);
    await expect(read.json()).resolves.toMatchObject({ voteScore: 1, viewerVote: 1 });

    const comment = await call(reader, `/api/posts/${postId}/comments`, {
      method: "POST",
      body: { content: "Thanks!" },
    });
    expect(comment.status).toBe(201);
    const commentBody = await json(comment);
    expect(comment.headers.get("location")).toBe(`/api/comments/${String(commentBody.id)}`);
    expect(commentBody).toMatchObject({
      postId,
      parentId: null,
      authorId: reader.user.id,
      author: { username: reader.user.username },
      deleted: false,
    });
    const reply = await call(author, `/api/posts/${postId}/comments`, {
      method: "POST",
      body: { content: "You are welcome.", parentId: commentBody.id },
    });
    expect(reply.status).toBe(201);

    const report = await call(reader, `/api/posts/${postId}/reports`, {
      method: "POST",
      body: { reason: "Spoiler" },
    });
    expect(report.status).toBe(201);
    await expect(report.json()).resolves.toMatchObject({
      postId,
      commentId: null,
      reason: "Spoiler",
      status: "open",
    });
    const again = await call(reader, `/api/posts/${postId}/reports`, {
      method: "POST",
      body: { reason: "Spoiler" },
    });
    expect(again.status).toBe(409);
    await expect(again.json()).resolves.toMatchObject({ code: "already_reported" });
    const commentReport = await call(
      author,
      `/api/comments/${String(commentBody.id)}/reports`,
      {
        method: "POST",
        body: { reason: "Rude" },
      },
    );
    expect(commentReport.status).toBe(201);

    const foreignDelete = await call(author, `/api/comments/${String(commentBody.id)}`, {
      method: "DELETE",
    });
    expect(foreignDelete.status).toBe(403);
    const deleteComment = await call(reader, `/api/comments/${String(commentBody.id)}`, {
      method: "DELETE",
    });
    expect(deleteComment.status).toBe(204);

    const comments = await call(author, `/api/posts/${postId}/comments`);
    const thread = await json(comments);
    expect(thread.nextCursor).toBeNull();
    expect(thread.items).toEqual([
      expect.objectContaining({ id: commentBody.id, deleted: true, content: "" }),
      expect.objectContaining({ parentId: commentBody.id, content: "You are welcome." }),
    ]);

    expect((await call(reader, `/api/posts/${postId}`, { method: "DELETE" })).status).toBe(403);
    expect((await call(author, `/api/posts/${postId}`, { method: "DELETE" })).status).toBe(204);
    expect((await call(reader, `/api/posts/${postId}`)).status).toBe(404);
  });

  it("pages the list with an opaque cursor", async () => {
    const problem = await createTestProblem();
    const author = await signIn();
    for (const title of ["One", "Two", "Three"]) {
      await testPrisma.problemPost.create({
        data: {
          problemId: problem.id,
          authorId: author.user.id,
          type: "discussion",
          title,
          content: "Discussion body",
        },
      });
    }
    const first = await json(
      await call(author, `/api/problems/${problem.id}/posts?type=discussion&limit=2`),
    );
    expect(first).toMatchObject({ totalCount: 3, nextCursor: "2" });
    expect(first.items).toHaveLength(2);
    const second = await json(
      await call(author, `/api/problems/${problem.id}/posts?type=discussion&limit=2&cursor=2`),
    );
    expect(second).toMatchObject({ totalCount: 3, nextCursor: null });
    expect(second.items).toHaveLength(1);
  });

  it("keeps editorials behind an accepted submission", async () => {
    const problem = await createTestProblem();
    const solver = await signIn();
    const stuck = await signIn();
    await createTestSubmission({
      userId: solver.user.id,
      problemId: problem.id,
      status: "accepted",
    });

    const locked = await call(stuck, `/api/problems/${problem.id}/posts?type=editorial`);
    expect(locked.status).toBe(403);
    await expect(locked.json()).resolves.toMatchObject({ code: "editorial_locked" });
    const lockedWrite = await call(stuck, `/api/problems/${problem.id}/posts`, {
      method: "POST",
      body: { type: "editorial", title: "Guess", content: "A guessed editorial body." },
    });
    expect(lockedWrite.status).toBe(403);

    const written = await call(solver, `/api/problems/${problem.id}/posts`, {
      method: "POST",
      body: { type: "editorial", title: "Solution", content: "Use a monotonic stack." },
    });
    expect(written.status).toBe(201);
    const editorialId = String((await json(written)).id);
    expect((await call(stuck, `/api/posts/${editorialId}`)).status).toBe(403);
    expect((await call(stuck, `/api/posts/${editorialId}/comments`)).status).toBe(403);
    const listed = await call(solver, `/api/problems/${problem.id}/posts?type=editorial`);
    expect(listed.status).toBe(200);
  });

  it("locks posts for a participant while the contest runs", async () => {
    const problem = await createTestProblem();
    const participant = await signIn();
    const contest = await createTestContest({
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 3_600_000),
    });
    await testPrisma.contestProblem.create({
      data: { contestId: contest.id, problemId: problem.id, ordinal: 1 },
    });
    await testPrisma.participation.create({
      data: {
        type: "contest",
        contestId: contest.id,
        userId: participant.user.id,
        status: "active",
      },
    });
    const res = await call(participant, `/api/problems/${problem.id}/posts?type=discussion`);
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: "posts_locked" });
  });

  it("still serves the browser session", async () => {
    const problem = await createTestProblem();
    const user = await createTestUser();
    const res = await callRoute({
      path: `/api/problems/${problem.id}/posts?type=discussion`,
      module: catchAll,
      user,
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ items: [], totalCount: 0 });
  });
});

async function plagiarismFixture() {
  const teacher = await signIn("teacher");
  const course = await createTestCourse({ ownerId: teacher.user.id });
  const student = await signIn();
  const outsider = await signIn("teacher");
  const peer = await createTestUser();
  for (const [userId, role] of [
    [teacher.user.id, "teacher"],
    [student.user.id, "student"],
    [peer.id, "student"],
  ] as const) {
    await testPrisma.courseMembership.create({
      data: { courseId: course.id, userId, role, status: "active", joinedAt: new Date() },
    });
  }
  const assignment = await testPrisma.assessment.create({
    data: {
      courseId: course.id,
      createdByUserId: teacher.user.id,
      title: "Plagiarism HW",
      summary: "for tests",
      status: "published",
      opensAt: new Date(Date.now() - 7_200_000),
      closesAt: new Date(Date.now() - 3_600_000),
    },
  });
  const problem = await createTestProblem({ authorId: teacher.user.id });
  await testPrisma.assessmentProblem.create({
    data: { assessmentId: assignment.id, problemId: problem.id, ordinal: 1, points: 100 },
  });
  return { teacher, student, outsider, peer, course, assignment, problem };
}

describe("nojv plagiarism over a CLI credential", () => {
  it("runs a report, lists pairs, compares sources and flags a pair", async () => {
    const { teacher, student, peer, course, assignment, problem } = await plagiarismFixture();
    const base = `/api/plagiarism/${assignment.id}`;

    const empty = await call(teacher, `${base}/reports?contextType=assessment`);
    expect(empty.status).toBe(200);
    await expect(empty.json()).resolves.toEqual({ items: [], nextCursor: null });

    dispatch.mockClear();
    const run = await call(teacher, `${base}/reports`, {
      method: "POST",
      body: { contextType: "assessment" },
    });
    expect(run.status).toBe(202);
    expect(run.headers.get("location")).toBe(`${base}/reports?contextType=assessment`);
    await expect(run.json()).resolves.toEqual({
      contextType: "assessment",
      contextId: assignment.id,
      status: "pending",
    });
    expect(dispatch).toHaveBeenCalledWith({
      targetId: assignment.id,
      targetType: "assessment",
      triggeredById: teacher.user.id,
    });

    await plagiarismDomain.saveResults(
      { type: "assessment", id: assignment.id },
      {
        pairs: [
          {
            problemId: problem.id,
            userId1: peer.id,
            userId2: student.user.id,
            similarity: 40,
            longest: 3,
            overlap: 5,
          },
          {
            problemId: problem.id,
            userId1: student.user.id,
            userId2: peer.id,
            similarity: 92,
            longest: 30,
            overlap: 50,
          },
        ],
      },
      null,
    );
    const pairKey = plagiarismDomain.buildPairKey(student.user.id, peer.id, problem.id);

    const flag = await call(teacher, "/api/plagiarism-flags", {
      method: "POST",
      body: {
        contextType: "assessment",
        contextId: assignment.id,
        problemId: problem.id,
        userAId: peer.id,
        userBId: student.user.id,
        note: "Same template from the lecture",
      },
    });
    expect(flag.status).toBe(201);
    const flagBody = await json(flag);
    expect(flag.headers.get("location")).toBe(`/api/plagiarism-flags/${String(flagBody.id)}`);
    expect(flagBody).toMatchObject({
      contextType: "assessment",
      contextId: assignment.id,
      pairKey,
      flaggedBy: teacher.user.id,
      note: "Same template from the lecture",
    });

    const report = await json(await call(teacher, `${base}/reports?contextType=assessment`));
    const [entry] = report.items as Record<string, unknown>[];
    expect(entry).toMatchObject({ status: "completed", reportUrl: null });
    expect(entry?.pairs).toEqual([
      expect.objectContaining({ pairKey, similarity: 92 }),
      expect.objectContaining({ pairKey, similarity: 40 }),
    ]);
    expect(entry?.flags).toEqual([
      expect.objectContaining({
        id: flagBody.id,
        pairKey,
        note: "Same template from the lecture",
      }),
    ]);

    await createTestSubmission({
      userId: student.user.id,
      problemId: problem.id,
      assessmentId: assignment.id,
      courseId: course.id,
      status: "accepted",
      sourceCode: "print(42)",
    });
    const source = await call(
      teacher,
      `${base}/sources/${student.user.id}/${problem.id}?contextType=assessment`,
    );
    expect(source.status).toBe(200);
    const sourceBody = await json(source);
    expect(sourceBody.files).toEqual([{ path: expect.any(String), content: "print(42)" }]);
    expect(typeof sourceBody.submissionId).toBe("string");
    const missing = await call(
      teacher,
      `${base}/sources/${peer.id}/${problem.id}?contextType=assessment`,
    );
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({ code: "source_not_found" });

    const unflag = await call(teacher, `/api/plagiarism-flags/${String(flagBody.id)}`, {
      method: "DELETE",
    });
    expect(unflag.status).toBe(204);
    const gone = await call(teacher, `/api/plagiarism-flags/${String(flagBody.id)}`, {
      method: "DELETE",
    });
    expect(gone.status).toBe(404);
  });

  it("refuses students and staff of other courses", async () => {
    const { student, outsider, peer, assignment, problem } = await plagiarismFixture();
    const base = `/api/plagiarism/${assignment.id}`;
    for (const who of [student, outsider]) {
      const requests = [
        call(who, `${base}/reports?contextType=assessment`),
        call(who, `${base}/reports`, { method: "POST", body: { contextType: "assessment" } }),
        call(who, `${base}/sources/${peer.id}/${problem.id}?contextType=assessment`),
        call(who, "/api/plagiarism-flags", {
          method: "POST",
          body: {
            contextType: "assessment",
            contextId: assignment.id,
            problemId: problem.id,
            userAId: peer.id,
            userBId: student.user.id,
          },
        }),
      ];
      for (const res of await Promise.all(requests)) expect(res.status).toBe(403);
    }
    expect(
      await testPrisma.plagiarismPairFlag.count({ where: { contextId: assignment.id } }),
    ).toBe(0);
  });

  it("lets a contest organiser read the contest's report", async () => {
    const organiser = await signIn("teacher");
    const stranger = await signIn("teacher");
    const contest = await createTestContest({ createdByUserId: organiser.user.id });
    const path = `/api/plagiarism/${contest.id}/reports?contextType=contest`;
    expect((await call(organiser, path)).status).toBe(200);
    expect((await call(stranger, path)).status).toBe(403);
    const unknown = await call(organiser, `/api/plagiarism/nope/reports?contextType=contest`);
    expect(unknown.status).toBe(404);
    const invalid = await call(
      organiser,
      `/api/plagiarism/${contest.id}/reports?contextType=x`,
    );
    expect(invalid.status).toBe(400);
  });
});

class RouteContext extends Context {
  constructor(private readonly token: string) {
    super(true, "test", "http://localhost:5173");
  }

  override client() {
    return Promise.resolve(
      createClient({
        url: "http://localhost:5173",
        token: this.token,
        fetch: async (input, init) => {
          const request = new Request(input, init);
          const url = new URL(request.url);
          const text = await request.text();
          return callRoute({
            path: url.pathname + url.search,
            module: catchAll,
            method: request.method,
            headers: Object.fromEntries(request.headers),
            ...(text ? { body: JSON.parse(text) as unknown } : {}),
          });
        },
      }),
    );
  }
}

function nojv(who: Signed) {
  const ctx = new RouteContext(who.token);
  const all: Command[] = [...postCommands, ...plagiarismCommands];
  return async (argv: string[]) => {
    const command = all.find((c) => c.path.every((p, i) => argv[i] === p));
    if (!command) throw new Error(`no command ${argv.join(" ")}`);
    const { values, positionals } = parseArgs({
      args: argv.slice(command.path.length),
      options: command.options ?? {},
      allowPositionals: true,
      strict: true,
    });
    expect(positionals.length).toBeLessThanOrEqual(command.positionals ?? 0);
    return (await command.run(ctx, values, positionals)) as Record<string, unknown>;
  };
}

describe("nojv commands against the route", () => {
  it("drives a discussion and a plagiarism review end to end", async () => {
    const problem = await createTestProblem();
    const author = await signIn();
    const reader = await signIn();
    const asAuthor = nojv(author);
    const asReader = nojv(reader);

    const post = await asAuthor([
      "posts",
      "create",
      problem.id,
      "--title",
      "Hint",
      "--content",
      "Think about prefix sums.",
    ]);
    const postId = String(post.id);
    const listed = await asReader(["posts", "list", problem.id]);
    expect(listed.items).toEqual([expect.objectContaining({ id: postId })]);
    await expect(asReader(["posts", "vote", postId, "up"])).resolves.toEqual({
      voteScore: 1,
      viewerVote: 1,
    });
    const comment = await asReader(["comments", "add", postId, "Thanks!"]);
    const shown = await asAuthor(["posts", "show", postId]);
    expect(shown.comments).toEqual([expect.objectContaining({ id: comment.id })]);
    await expect(
      asReader(["posts", "report", postId, "--reason", "Spoiler"]),
    ).resolves.toMatchObject({ postId, status: "open" });
    await expect(asReader(["comments", "delete", String(comment.id)])).resolves.toMatchObject({
      deleted: false,
      dryRun: true,
    });
    await expect(
      asReader(["comments", "delete", String(comment.id), "--yes"]),
    ).resolves.toMatchObject({ deleted: true });
    await expect(asAuthor(["posts", "delete", postId])).resolves.toMatchObject({
      deleted: false,
      dryRun: true,
      post: { title: "Hint" },
    });
    await expect(asAuthor(["posts", "delete", postId, "--yes"])).resolves.toMatchObject({
      deleted: true,
    });

    const { teacher, student, peer, assignment, problem: hw } = await plagiarismFixture();
    const asTeacher = nojv(teacher);
    const where = ["--assignment", assignment.id];
    await expect(asTeacher(["plagiarism", "status", ...where])).resolves.toMatchObject({
      report: null,
    });
    await expect(asTeacher(["plagiarism", "run", ...where])).resolves.toMatchObject({
      status: "pending",
    });
    await plagiarismDomain.saveResults(
      { type: "assessment", id: assignment.id },
      {
        pairs: [
          {
            problemId: hw.id,
            userId1: student.user.id,
            userId2: peer.id,
            similarity: 88,
            longest: 10,
            overlap: 20,
          },
        ],
      },
      null,
    );
    const pairKey = plagiarismDomain.buildPairKey(student.user.id, peer.id, hw.id);
    await expect(asTeacher(["plagiarism", "status", ...where])).resolves.toMatchObject({
      status: "completed",
      pairCount: 1,
      flaggedCount: 0,
    });
    const flag = await asTeacher([
      "plagiarism",
      "flag",
      peer.id,
      student.user.id,
      "A",
      ...where,
      "--note",
      "ok",
    ]);
    expect(flag).toMatchObject({ pairKey, note: "ok" });
    await expect(asTeacher(["plagiarism", "pairs", ...where])).resolves.toMatchObject({
      items: [],
      status: "completed",
    });
    await expect(
      asTeacher(["plagiarism", "pairs", ...where, "--flagged"]),
    ).resolves.toMatchObject({ items: [{ pairKey, flagId: flag.id }] });
    await expect(
      asTeacher(["plagiarism", "unflag", student.user.id, peer.id, hw.id, ...where]),
    ).resolves.toEqual({ removed: false, flag: { id: flag.id }, dryRun: true });
    await expect(
      asTeacher(["plagiarism", "unflag", pairKey, ...where, "--yes"]),
    ).resolves.toEqual({ removed: true, flag: { id: flag.id } });
  });
});
