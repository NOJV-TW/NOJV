import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

import { apiTokenDomain } from "@nojv/application";

import { createClient } from "../../../packages/cli/src/lib/client";
import { createTestProblem, createTestUser, testPrisma } from "../../fixtures/factories";
import { callRoute } from "./_harness";

vi.mock("#lib/auth.server.js", () => ({
  getAuth: () => ({
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const userId = headers.get("x-test-user-id");
        if (!userId) return null;
        const { testPrisma } = await import("../../fixtures/factories");
        const user = await testPrisma.user.findUnique({ where: { id: userId } });
        return user ? { session: { id: "test-session", userId }, user } : null;
      },
    },
  }),
}));

vi.mock("#lib/server/shared/rate-limiter.js", async () => {
  const actual = await vi.importActual<typeof import("#lib/server/shared/rate-limiter.js")>(
    "#lib/server/shared/rate-limiter.js",
  );
  return {
    ...actual,
    writeApiRateLimiter: { ...actual.writeApiRateLimiter, consume: async () => "allowed" },
  };
});

const catchAll = await import("../../../apps/web/src/routes/api/[...rest]/+server");

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

async function signIn(platformRole: "teacher" | "student" = "teacher") {
  const user = await createTestUser({ platformRole });
  const { token } = await apiTokenDomain.createApiToken({
    expiresInDays: 30,
    name: "integration",
    userId: user.id,
  });
  return { user, headers: { authorization: `Bearer ${token}`, "x-nojv-client": "cli/0.1.0" } };
}

type Caller = Awaited<ReturnType<typeof signIn>>;

function api(
  who: Caller,
  method: string,
  path: string,
  extra: { body?: unknown; formData?: FormData } = {},
) {
  return callRoute({
    path: `/api${path}`,
    method,
    module: catchAll,
    params: { rest: path.slice(1).split("?")[0] ?? "" },
    headers: who.headers,
    ...extra,
  });
}

async function draftOf(author: Caller) {
  return createTestProblem({
    authorId: author.user.id,
    status: "draft",
    visibility: "private",
    imageInventoryComplete: true,
  });
}

describe("problem authoring with CLI credentials", () => {
  it("creates, edits, reads and deletes a draft", async () => {
    const author = await signIn();
    const created = await api(author, "POST", "/problems", { body: { mode: "standard" } });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(created.headers.get("location")).toBe(`/api/problems/${id}`);

    const edited = await api(author, "PATCH", `/problems/${id}`, {
      body: {
        title: "Sum",
        statement: "Add two numbers.",
        outputFormat: "One integer.",
        difficulty: "easy",
        tags: ["Math"],
        timeLimitMs: 2000,
        memoryLimitMb: 128,
        samples: [{ input: "1 2", output: "3" }],
      },
    });
    expect(edited.status, await edited.clone().text()).toBe(200);
    await expect(edited.json()).resolves.toEqual({ id });

    const read = await api(author, "GET", `/problems/${id}`);
    await expect(read.json()).resolves.toMatchObject({
      title: "Sum",
      statement: "Add two numbers.",
      outputFormat: "One integer.",
      tags: ["Math"],
      timeLimitMs: 2000,
      memoryLimitMb: 128,
      status: "draft",
    });

    const badTag = await api(author, "PATCH", `/problems/${id}`, { body: { tags: ["Nope"] } });
    expect(badTag.status).toBe(400);

    const publish = await api(author, "PATCH", `/problems/${id}`, {
      body: { status: "published" },
    });
    expect(publish.status).toBe(409);

    expect((await api(author, "DELETE", `/problems/${id}`)).status).toBe(204);
  }, 60_000);

  it("refuses edits from students and outsiders", async () => {
    const author = await signIn();
    const outsider = await signIn();
    const student = await signIn("student");
    const problem = await draftOf(author);

    for (const who of [outsider, student]) {
      const res = await api(who, "PATCH", `/problems/${problem.id}`, { body: { title: "x" } });
      expect(res.status).toBe(403);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
      expect((await api(who, "GET", `/problems/${problem.id}/testcase-sets`)).status).toBe(404);
    }
    const published = await createTestProblem({ authorId: author.user.id });
    const revert = await api(author, "PATCH", `/problems/${published.id}`, {
      body: { status: "draft" },
    });
    expect(revert.status).toBe(409);
  }, 60_000);

  it("manages subtasks and test cases", async () => {
    const author = await signIn();
    const outsider = await signIn();
    const problem = await draftOf(author);
    const base = `/problems/${problem.id}`;

    const created = await api(author, "POST", `${base}/testcase-sets`, {
      body: {
        cases: [
          { input: "2 3\n", output: "5\n" },
          { input: "4 4\n", output: "8\n" },
        ],
        weight: 3,
      },
    });
    expect(created.status).toBe(201);
    const set = (await created.json()) as { id: string; name: string; caseCount: number };
    expect(set.caseCount).toBe(2);
    expect(created.headers.get("location")).toBe(`/api${base}/testcase-sets/${set.id}`);

    const listed = await api(author, "GET", `${base}/testcase-sets`);
    const sets = (await listed.json()) as {
      items: { id: string; weight: number; testcases: { id: string; inputSize: number }[] }[];
      nextCursor: null;
    };
    expect(sets.nextCursor).toBeNull();
    const added = sets.items.find((s) => s.id === set.id);
    expect(added).toMatchObject({ weight: 3 });
    expect(added?.testcases).toHaveLength(2);
    const caseId = added?.testcases[0]?.id ?? "";

    const reweighted = await api(author, "PATCH", `${base}/testcase-sets/${set.id}`, {
      body: { weight: 5 },
    });
    await expect(reweighted.json()).resolves.toMatchObject({ id: set.id, weight: 5 });

    const single = await api(author, "GET", `${base}/testcases/${caseId}`);
    expect(single.status).toBe(403);
    await expect(single.json()).resolves.toMatchObject({ code: "credential_not_accepted" });
    const patch = { body: { output: "6\n" } };
    expect((await api(author, "PATCH", `${base}/testcases/${caseId}`, patch)).status).toBe(204);
    expect((await api(outsider, "PATCH", `${base}/testcases/${caseId}`, patch)).status).toBe(
      403,
    );

    const archive = await api(author, "GET", `${base}/testcase-archive`);
    expect(archive.status).toBe(200);
    expect(archive.headers.get("content-type")).toBe("application/zip");
    expect(archive.headers.get("content-disposition")).toMatch(/^attachment; filename=/);
    expect(archive.headers.get("cache-control")).toBe("private, no-store");
    const zip = await JSZip.loadAsync(await archive.arrayBuffer());
    expect(Object.keys(zip.files).filter((f) => f.endsWith(".in"))).toHaveLength(3);
    const contents = Object.fromEntries(
      await Promise.all(
        Object.values(zip.files).map(async (f) => [f.name, await f.async("string")] as const),
      ),
    );
    const patched = Object.keys(contents).find(
      (f) => f.endsWith(".in") && contents[f] === "2 3\n",
    );
    expect(patched && contents[patched.replace(/\.in$/, ".out")]).toBe("6\n");

    expect((await api(author, "DELETE", `${base}/testcases/${caseId}`)).status).toBe(204);
    expect((await api(author, "DELETE", `${base}/testcase-sets/${set.id}`)).status).toBe(204);
    const after = (await (await api(author, "GET", `${base}/testcase-sets`)).json()) as {
      items: unknown[];
    };
    expect(after.items).toHaveLength(1);
  }, 60_000);

  it("sets and reads the checker, interactor, judge config and workspace", async () => {
    const author = await signIn();
    const outsider = await signIn();
    const problem = await draftOf(author);
    const base = `/problems/${problem.id}`;

    const noInteractor = await api(author, "GET", `${base}/interactor`);
    expect(noInteractor.status).toBe(404);
    await expect(noInteractor.json()).resolves.toMatchObject({ code: "no_interactor" });

    const set = await api(author, "PUT", `${base}/checker`, {
      body: { language: "python", content: "print('ok')\n" },
    });
    expect(set.status).toBe(204);
    await expect((await api(author, "GET", `${base}/checker`)).json()).resolves.toEqual({
      language: "python",
      content: "print('ok')\n",
    });
    expect(
      (
        await api(outsider, "PUT", `${base}/checker`, {
          body: { language: "python", content: "x" },
        })
      ).status,
    ).toBe(403);
    expect((await api(outsider, "GET", `${base}/checker`)).status).toBe(404);

    const standard = await api(author, "PUT", `${base}/judge-config`, {
      body: { judgeConfig: { type: "standard", compare: { caseSensitive: false } } },
    });
    expect(standard.status).toBe(204);
    expect((await api(author, "GET", `${base}/checker`)).status).toBe(404);
    const row = await testPrisma.problem.findUniqueOrThrow({ where: { id: problem.id } });
    expect(row.judgeConfig).toMatchObject({
      type: "standard",
      compare: { caseSensitive: false },
    });

    const workspace = await api(author, "PUT", `${base}/workspace`, {
      body: {
        files: [
          {
            language: "cpp",
            path: "main.cpp",
            content: "int main(){}\n",
            visibility: "editable",
          },
        ],
      },
    });
    await expect(workspace.json()).resolves.toEqual({ fileCount: 1 });
    await expect((await api(author, "GET", `${base}/workspace`)).json()).resolves.toMatchObject(
      {
        files: [{ language: "cpp", path: "main.cpp", content: "int main(){}\n" }],
      },
    );
    const broken = await api(author, "PUT", `${base}/workspace`, {
      body: {
        files: [{ language: "cpp", path: "lib.h", content: "", visibility: "readonly" }],
      },
    });
    expect(broken.status).toBe(400);
  }, 60_000);

  it("pushes and pulls a bundle", async () => {
    const author = await signIn();
    const student = await signIn("student");
    const problem = await draftOf(author);
    const zip = new JSZip();
    zip.file("testcases/0/input.txt", "1 1\n");
    zip.file("testcases/0/answer.txt", "2\n");
    zip.file("workspace/main.py", "print(sum(map(int, input().split())))\n");
    zip.file("checker.py", "print('ok')\n");
    const body = await zip.generateAsync({ type: "uint8array" });

    const push = (who: Caller) =>
      callRoute({
        path: `/api/problems/${problem.id}/bundle`,
        method: "PUT",
        module: catchAll,
        params: { id: problem.id },
        headers: { ...who.headers, "content-type": "application/zip" },
        rawBody: new Uint8Array(body),
      });

    const denied = await push(student);
    expect(denied.status).toBe(403);
    expect(denied.headers.get("content-type")).toBe("application/problem+json");

    const pushed = await push(author);
    expect(pushed.status, await pushed.clone().text()).toBe(200);
    await expect(pushed.json()).resolves.toEqual({
      id: problem.id,
      testcaseCount: 1,
      workspaceCount: 1,
    });

    const pulled = await callRoute({
      path: `/api/problems/${problem.id}/bundle`,
      module: catchAll,
      params: { id: problem.id },
      headers: author.headers,
    });
    expect(pulled.headers.get("content-type")).toBe("application/zip");
    const files = await JSZip.loadAsync(await pulled.arrayBuffer());
    expect(Object.keys(files.files).sort()).toEqual(
      expect.arrayContaining([
        "checker.py",
        "testcases/0/answer.txt",
        "testcases/0/input.txt",
        "workspace/main.py",
      ]),
    );
  }, 60_000);

  it("keeps subtasks through a bundle push and pull", async () => {
    const author = await signIn();
    const problem = await draftOf(author);
    const push = (files: Record<string, string>) => {
      const zip = new JSZip();
      for (const [name, content] of Object.entries(files)) zip.file(name, content);
      return zip.generateAsync({ type: "uint8array" }).then((body) =>
        callRoute({
          path: `/api/problems/${problem.id}/bundle`,
          method: "PUT",
          module: catchAll,
          params: { id: problem.id },
          headers: { ...author.headers, "content-type": "application/zip" },
          rawBody: new Uint8Array(body),
        }),
      );
    };
    const cases = {
      "testcases/0/input.txt": "a\n",
      "testcases/0/answer.txt": "A\n",
      "testcases/1/input.txt": "b\n",
      "testcases/1/answer.txt": "B\n",
      "testcases/2/input.txt": "c\n",
      "testcases/2/answer.txt": "C\n",
    };

    const pushed = await push({
      ...cases,
      "subtasks.json": JSON.stringify([
        { weight: 30, description: "small", cases: [1] },
        { weight: 70, cases: [2, 0] },
      ]),
    });
    expect(pushed.status, await pushed.clone().text()).toBe(200);
    await expect(pushed.json()).resolves.toMatchObject({ testcaseCount: 3 });
    const sets = await testPrisma.testcaseSet.findMany({
      where: { problemId: problem.id },
      orderBy: { ordinal: "asc" },
      include: { testcases: { orderBy: { ordinal: "asc" } } },
    });
    expect(sets.map((set) => [set.name, set.weight, set.description])).toEqual([
      ["subtask #1", 30, "small"],
      ["subtask #2", 70, ""],
    ]);
    expect(sets.map((set) => set.testcases.length)).toEqual([1, 2]);

    const pulled = await callRoute({
      path: `/api/problems/${problem.id}/bundle`,
      module: catchAll,
      params: { id: problem.id },
      headers: author.headers,
    });
    const files = await JSZip.loadAsync(await pulled.arrayBuffer());
    const manifest = JSON.parse((await files.file("subtasks.json")?.async("string")) ?? "null");
    expect(manifest).toEqual([
      { description: "small", weight: 30, cases: [0] },
      { description: "", weight: 70, cases: [1, 2] },
    ]);
    await expect(files.file("testcases/0/input.txt")?.async("string")).resolves.toBe("b\n");
    await expect(files.file("testcases/1/input.txt")?.async("string")).resolves.toBe("c\n");
    await expect(files.file("testcases/2/input.txt")?.async("string")).resolves.toBe("a\n");

    for (const subtasks of [
      "not json",
      JSON.stringify([{ cases: [0, 1] }]),
      JSON.stringify([{ cases: [0, 1, 2, 3] }]),
      JSON.stringify([{ cases: [0, 1] }, { cases: [1, 2] }]),
    ]) {
      const bad = await push({ ...cases, "subtasks.json": subtasks });
      expect(bad.status, subtasks).toBe(400);
    }
    expect(await testPrisma.testcaseSet.count({ where: { problemId: problem.id } })).toBe(2);
  }, 60_000);

  it("lists the problems the caller can edit", async () => {
    const author = await signIn();
    const other = await signIn();
    const draft = await draftOf(author);
    const published = await createTestProblem({ authorId: author.user.id });
    const foreign = await draftOf(other);

    const listed = await api(author, "GET", "/problems/editable?sort=desc");
    expect(listed.status, await listed.clone().text()).toBe(200);
    const body = (await listed.json()) as {
      items: { id: string; status: string; visibility: string }[];
      nextCursor: null;
    };
    expect(body.nextCursor).toBeNull();
    expect(body.items.map((item) => item.id).sort()).toEqual([draft.id, published.id].sort());
    expect(body.items.find((item) => item.id === draft.id)).toMatchObject({
      status: "draft",
      visibility: "private",
    });
    expect(body.items.some((item) => item.id === foreign.id)).toBe(false);
    expect((await api(author, "GET", "/problems/editable?sort=sideways")).status).toBe(400);
  }, 60_000);

  it("reads and sets an Advanced problem's images", async () => {
    const author = await signIn();
    const outsider = await signIn();
    await testPrisma.user.update({
      where: { id: author.user.id },
      data: { canCreateAdvancedProblems: true },
    });
    const created = await api(author, "POST", "/problems", { body: { mode: "advanced" } });
    expect(created.status, await created.clone().text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const base = `/problems/${id}/advanced-config`;
    const digest = `sha256:${"b".repeat(64)}`;
    const images = {
      runImageRef: `ghcr.io/nojv-tw/run@${digest}`,
      gradeImageRef: `ghcr.io/nojv-tw/grade@${digest}`,
    };

    const initial = await api(author, "GET", base);
    expect(initial.status, await initial.clone().text()).toBe(200);
    await expect(initial.json()).resolves.toMatchObject({
      verified: false,
      registryNamespace: null,
      allowedRegistries: expect.arrayContaining(["ghcr.io"]),
    });

    const set = await api(author, "PUT", base, {
      body: { ...images, maxScore: 50, requiredPaths: ["main.c"] },
    });
    expect(set.status, await set.clone().text()).toBe(204);
    await expect((await api(author, "GET", base)).json()).resolves.toEqual({
      config: {
        ...images,
        networkMode: "none",
        serviceImageRef: null,
        maxScore: 50,
        requiredPaths: ["main.c"],
      },
      verified: false,
      allowedRegistries: expect.arrayContaining(["ghcr.io"]),
      registryNamespace: null,
    });

    const unpinned = await api(author, "PUT", base, {
      body: { ...images, runImageRef: "ghcr.io/nojv-tw/run:latest" },
    });
    expect(unpinned.status).toBe(400);
    await expect(unpinned.json()).resolves.toMatchObject({
      detail: expect.stringContaining("digest-pinned"),
    });
    const noService = await api(author, "PUT", base, {
      body: { ...images, networkMode: "service" },
    });
    expect(noService.status).toBe(400);

    expect((await api(outsider, "GET", base)).status).toBe(404);
    expect((await api(outsider, "PUT", base, { body: images })).status).toBe(403);
    await testPrisma.problem.update({ where: { id }, data: { status: "published" } });
    expect((await api(author, "PUT", base, { body: images })).status).toBe(409);
    await testPrisma.problem.update({ where: { id }, data: { status: "draft" } });
    await testPrisma.user.update({
      where: { id: author.user.id },
      data: { canCreateAdvancedProblems: false },
    });
    expect((await api(author, "PUT", base, { body: images })).status).toBe(403);

    const standard = await draftOf(author);
    expect((await api(author, "GET", `/problems/${standard.id}/advanced-config`)).status).toBe(
      409,
    );
  }, 60_000);

  it("uploads images, forks public problems and refuses outsiders", async () => {
    const author = await signIn();
    const outsider = await signIn();
    const student = await signIn("student");
    const problem = await draftOf(author);

    const form = () => {
      const data = new FormData();
      data.set("image", new File([PNG], "dot.png", { type: "image/png" }));
      return data;
    };
    const uploaded = await api(author, "POST", `/problems/${problem.id}/images`, {
      formData: form(),
    });
    expect(uploaded.status, await uploaded.clone().text()).toBe(201);
    const { url } = (await uploaded.json()) as { url: string };
    expect(url).toMatch(`/api/storage/problem-images/${problem.id}/`);
    expect(uploaded.headers.get("location")).toBe(url);
    const denied = await api(outsider, "POST", `/problems/${problem.id}/images`, {
      formData: form(),
    });
    expect(denied.status).toBe(403);
    expect(await testPrisma.uploadedImage.count({ where: { problemId: problem.id } })).toBe(1);

    const source = await createTestProblem();
    const fork = await api(author, "POST", `/problems/${source.id}/forks`);
    expect(fork.status).toBe(201);
    const forked = (await fork.json()) as { id: string };
    expect(fork.headers.get("location")).toBe(`/api/problems/${forked.id}`);
    expect(
      await testPrisma.problem.findUniqueOrThrow({ where: { id: forked.id } }),
    ).toMatchObject({ authorId: author.user.id, status: "draft", visibility: "private" });
    expect((await api(student, "POST", `/problems/${source.id}/forks`)).status).toBe(403);
  }, 60_000);

  it("round-trips binary bodies through the CLI's typed client", async () => {
    const author = await signIn();
    const problem = await draftOf(author);
    const client = createClient({
      url: "http://localhost:5173",
      token: author.headers.authorization.slice("Bearer ".length),
      fetch: async (input) => {
        const request = input as Request;
        const url = new URL(request.url);
        const rest = url.pathname.replace(/^\/api\//, "");
        const body = ["GET", "HEAD"].includes(request.method)
          ? undefined
          : new Uint8Array(await request.arrayBuffer());
        return callRoute({
          path: `${url.pathname}${url.search}`,
          method: request.method,
          module: catchAll,
          params: { rest },
          headers: Object.fromEntries(request.headers),
          ...(body ? { rawBody: body } : {}),
        });
      },
    });

    const zip = new JSZip();
    zip.file("testcases/0/input.txt", "5\n");
    zip.file("testcases/0/answer.txt", "25\n");
    const pushed = await client.problems.importBundle({
      params: { id: problem.id },
      body: new File([await zip.generateAsync({ type: "uint8array" })], "b.zip", {
        type: "application/zip",
      }),
    });
    expect(pushed).toEqual({ id: problem.id, testcaseCount: 1, workspaceCount: 0 });

    const pulled = await client.problems.exportBundle({ id: problem.id });
    const files = await JSZip.loadAsync(await pulled.arrayBuffer());
    await expect(files.file("testcases/0/answer.txt")?.async("string")).resolves.toBe("25\n");

    const archive = await client.problems.testcaseArchive({ id: problem.id });
    expect(archive.body.size).toBeGreaterThan(0);

    const image = await client.problems.uploadImage({
      id: problem.id,
      image: new File([PNG], "dot.png", { type: "image/png" }),
    });
    expect(image.body.url).toMatch(`/api/storage/problem-images/${problem.id}/`);

    await client.problems.setInteractor({
      id: problem.id,
      language: "cpp",
      content: "int main(){}",
    });
    await expect(client.problems.getInteractor({ id: problem.id })).resolves.toEqual({
      language: "cpp",
      content: "int main(){}",
    });
    await client.problems.delete({ id: problem.id });
    expect(await testPrisma.problem.findUnique({ where: { id: problem.id } })).toBeNull();
  }, 60_000);

  it("blocks the exam judge program from the CLI", async () => {
    const student = await signIn("student");
    const problem = await createTestProblem();
    const res = await api(
      student,
      "GET",
      `/problems/${problem.id}/judge-program?context[type]=exam&context[examId]=exam_x`,
    );
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: "exam_cli_forbidden" });
  }, 60_000);
});
