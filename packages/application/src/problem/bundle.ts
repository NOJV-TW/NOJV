import { ensureProblemImageInventory } from "../shared/uploaded-image";
import { assertProblemStorageBudget } from "./storage-budget";
import { randomUUID } from "node:crypto";
import { PassThrough, Readable } from "node:stream";

import { ZipArchive } from "archiver";
import { Open, type File as ZipFile } from "unzipper";

import {
  Prisma,
  problemRepo,
  problemWorkspaceFileRepo,
  runTransaction,
  testcaseRepo,
  testcaseSetRepo,
} from "@nojv/db";
import {
  problemBundleSubtasksSchema,
  type JudgeConfig,
  type JudgeScriptLanguage,
  type Language,
  type ProblemBundleSubtasks,
} from "@nojv/core";
import { parsePersistedJudgeConfig } from "./judge-config";

import { ConflictError, ValidationError } from "../shared/errors";

import {
  assertProblemEditAccess,
  lockProblemForEdit,
  assertProblemOwnership,
  type ProblemActorContext,
} from "./permissions";
import { PROBLEM_STORAGE_BUDGET_BYTES } from "./storage-budget";
import { assertInUseProblemAwardsPoints } from "./subtask-points";
import { MAX_TESTCASE_SETS_PER_PROBLEM, subtaskName } from "./testcase";
import { readZipEntryBounded } from "./zip-utils";

import {
  checkerKey as checkerKeyFor,
  assertStorageObjectPointer,
  getVerifiedText,
  interactorKey as interactorKeyFor,
  putImmutableText,
  storagePointerFor,
  testcaseInputKey,
  testcaseOutputKey,
  workspaceFileKey,
  type StorageObjectPointer,
} from "@nojv/storage";

import { storage } from "../shared/storage-singleton";
import {
  commitStoragePointerSwap,
  guardStorageObjectWrites,
} from "../shared/storage-object-lifecycle";

const MAX_BUNDLE_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_BUNDLE_ENTRIES = 200;
const SUBTASKS_ENTRY = "subtasks.json";

const CHECKER_SCRIPT_LANG: Record<string, JudgeScriptLanguage> = {
  cpp: "cpp",
  py: "python",
};

const WORKSPACE_LANG_BY_EXT: Record<string, Language> = {
  c: "c",
  cpp: "cpp",
  go: "go",
  java: "java",
  js: "javascript",
  py: "python",
  rs: "rust",
  ts: "typescript",
};

interface BundleTestcase {
  index: number;
  input: string;
  answer: string | null;
}

interface BundleWorkspaceFile {
  language: Language;
  path: string;
  content: string;
}

interface BundleValidatorScript {
  language: JudgeScriptLanguage;
  content: string;
}

interface ParsedBundle {
  testcases: BundleTestcase[];
  workspace: BundleWorkspaceFile[];
  checker: BundleValidatorScript | null;
  interactor: BundleValidatorScript | null;
  subtasks: ProblemBundleSubtasks | null;
  totalBytes: number;
}

function isUnsafePath(p: string): boolean {
  if (p.length === 0) return true;
  if (p.startsWith("/")) return true;
  if (p.includes("\\")) return true;
  if (p.includes("\0")) return true;
  return p.split("/").includes("..");
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

async function openBundleEntries(zipBuffer: Buffer): Promise<ZipFile[]> {
  let archive;
  try {
    archive = await Open.buffer(zipBuffer);
  } catch (err) {
    throw new ValidationError(
      `Invalid zip archive: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const fileEntries = archive.files.filter((f) => f.type === "File");

  if (fileEntries.length > MAX_BUNDLE_ENTRIES) {
    throw new ConflictError(
      `Bundle has too many entries (${String(fileEntries.length)} > ${String(MAX_BUNDLE_ENTRIES)}).`,
    );
  }

  for (const entry of fileEntries) {
    if (isUnsafePath(entry.path)) {
      throw new ValidationError(`Invalid path in bundle: ${entry.path}`);
    }
  }

  return fileEntries;
}

interface BundleAccumulator {
  testcaseMap: Map<number, { input?: string; answer?: string }>;
  workspace: BundleWorkspaceFile[];
  checker: BundleValidatorScript | null;
  interactor: BundleValidatorScript | null;
  subtasks: ProblemBundleSubtasks | null;
}

function ingestTestcaseEntry(path: string, text: string, acc: BundleAccumulator): boolean {
  const testcaseMatch = /^testcases\/(\d+)\/(input|answer)\.txt$/.exec(path);
  if (!testcaseMatch) return false;
  const idx = Number(testcaseMatch[1]);
  const field = testcaseMatch[2] as "input" | "answer";
  const bucket = acc.testcaseMap.get(idx) ?? {};
  bucket[field] = text;
  acc.testcaseMap.set(idx, bucket);
  return true;
}

function ingestWorkspaceEntry(path: string, text: string, acc: BundleAccumulator): boolean {
  if (!path.startsWith("workspace/")) return false;
  const relPath = path.slice("workspace/".length);
  if (relPath.length === 0) return true;
  const ext = extOf(relPath);
  const lang = WORKSPACE_LANG_BY_EXT[ext];
  if (!lang) {
    throw new ValidationError(`Unsupported workspace file extension in bundle: ${relPath}`);
  }
  acc.workspace.push({ language: lang, path: relPath, content: text });
  return true;
}

function ingestValidatorEntry(path: string, text: string, acc: BundleAccumulator): boolean {
  const validatorMatch = /^(checker|interactor)\.(cpp|py|js)$/.exec(path);
  if (!validatorMatch) return false;
  const [, roleRaw, ext = ""] = validatorMatch;
  const role = roleRaw as "checker" | "interactor";
  const lang = CHECKER_SCRIPT_LANG[ext];
  if (!lang) {
    throw new ValidationError(
      `Unsupported ${role} script extension: .${ext} (only .cpp and .py are accepted).`,
    );
  }
  const script: BundleValidatorScript = { language: lang, content: text };
  if (role === "checker") acc.checker = script;
  else acc.interactor = script;
  return true;
}

function ingestSubtasksEntry(path: string, text: string, acc: BundleAccumulator): boolean {
  if (path !== SUBTASKS_ENTRY) return false;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ValidationError(`${SUBTASKS_ENTRY} is not valid JSON.`);
  }
  const parsed = problemBundleSubtasksSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(`Invalid ${SUBTASKS_ENTRY}: ${parsed.error.message}`);
  }
  acc.subtasks = parsed.data;
  return true;
}

function materializeTestcases(
  testcaseMap: Map<number, { input?: string; answer?: string }>,
): BundleTestcase[] {
  const testcases: BundleTestcase[] = [];
  const sortedIndices = Array.from(testcaseMap.keys()).sort((a, b) => a - b);
  for (const idx of sortedIndices) {
    const bucket = testcaseMap.get(idx);
    if (bucket?.input === undefined) continue;
    testcases.push({
      index: idx,
      input: bucket.input,
      answer: bucket.answer ?? null,
    });
  }
  return testcases;
}

async function parseBundle(zipBuffer: Buffer): Promise<ParsedBundle> {
  const fileEntries = await openBundleEntries(zipBuffer);

  const acc: BundleAccumulator = {
    testcaseMap: new Map(),
    workspace: [],
    checker: null,
    interactor: null,
    subtasks: null,
  };
  let runningBytes = 0;

  for (const entry of fileEntries) {
    const remaining = MAX_BUNDLE_UNCOMPRESSED_BYTES - runningBytes;
    const buf = await readZipEntryBounded(
      entry,
      remaining,
      (path) =>
        new ConflictError(
          `Bundle entry "${path}" pushes inflated total past ${String(MAX_BUNDLE_UNCOMPRESSED_BYTES)} bytes.`,
        ),
    );
    runningBytes += buf.byteLength;
    const text = buf.toString("utf8");

    if (ingestTestcaseEntry(entry.path, text, acc)) continue;
    if (ingestWorkspaceEntry(entry.path, text, acc)) continue;
    if (ingestSubtasksEntry(entry.path, text, acc)) continue;
    ingestValidatorEntry(entry.path, text, acc);
  }

  return {
    testcases: materializeTestcases(acc.testcaseMap),
    workspace: acc.workspace,
    checker: acc.checker,
    interactor: acc.interactor,
    subtasks: acc.subtasks,
    totalBytes: runningBytes,
  };
}

interface PreparedTestcase {
  index: number;
  id: string;
  inputStorage: StorageObjectPointer;
  outputStorage: StorageObjectPointer | null;
}

interface PreparedWorkspaceFile {
  id: string;
  contentStorage: StorageObjectPointer;
  language: Language;
  path: string;
}

async function prepareTestcases(
  problemId: string,
  testcases: BundleTestcase[],
): Promise<PreparedTestcase[]> {
  const client = storage();
  return Promise.all(
    testcases.map(async (testcase) => {
      const id = randomUUID();
      const version = randomUUID();
      const [inputStorage, outputStorage] = await Promise.all([
        putGuardedText(client, testcaseInputKey(problemId, id, version), testcase.input),
        testcase.answer === null
          ? Promise.resolve(null)
          : putGuardedText(client, testcaseOutputKey(problemId, id, version), testcase.answer),
      ]);
      return { index: testcase.index, id, inputStorage, outputStorage };
    }),
  );
}

async function prepareWorkspaceFiles(
  problemId: string,
  workspace: BundleWorkspaceFile[],
): Promise<PreparedWorkspaceFile[]> {
  const client = storage();
  return Promise.all(
    workspace.map(async (file) => {
      const id = randomUUID();
      return {
        id,
        contentStorage: await putGuardedText(
          client,
          workspaceFileKey(problemId, id, randomUUID()),
          file.content,
        ),
        language: file.language,
        path: file.path,
      };
    }),
  );
}

function assertNoDuplicateWorkspaceFiles(prepared: PreparedWorkspaceFile[]): void {
  const seenWorkspace = new Set<string>();
  for (const w of prepared) {
    const key = `${w.language}::${w.path}`;
    if (seenWorkspace.has(key)) {
      throw new ConflictError(
        `Workspace bundle contains duplicate file: language=${w.language} path=${w.path}`,
      );
    }
    seenWorkspace.add(key);
  }
}

interface PlannedSubtask {
  name: string;
  description: string;
  weight: number;
  testcases: PreparedTestcase[];
}

function planSubtasks(
  testcases: PreparedTestcase[],
  subtasks: ProblemBundleSubtasks | null,
): PlannedSubtask[] {
  if (!subtasks) {
    return testcases.length === 0
      ? []
      : [{ name: "Imported", description: "", weight: 1, testcases }];
  }
  if (subtasks.length > MAX_TESTCASE_SETS_PER_PROBLEM) {
    throw new ValidationError(
      `${SUBTASKS_ENTRY} lists more than ${String(MAX_TESTCASE_SETS_PER_PROBLEM)} subtasks.`,
    );
  }
  const byIndex = new Map(testcases.map((testcase) => [testcase.index, testcase]));
  const assigned = new Set<number>();
  const planned = subtasks.map((subtask, ordinal) => ({
    name: subtaskName(ordinal),
    description: subtask.description,
    weight: subtask.weight,
    testcases: subtask.cases.map((index) => {
      const testcase = byIndex.get(index);
      if (!testcase) {
        throw new ValidationError(
          `${SUBTASKS_ENTRY} lists case ${String(index)}, but testcases/${String(index)}/input.txt is missing.`,
        );
      }
      if (assigned.has(index)) {
        throw new ValidationError(
          `${SUBTASKS_ENTRY} lists case ${String(index)} in more than one subtask.`,
        );
      }
      assigned.add(index);
      return testcase;
    }),
  }));
  const unassigned = testcases.find((testcase) => !assigned.has(testcase.index));
  if (unassigned) {
    throw new ValidationError(
      `Case ${String(unassigned.index)} is not in any subtask of ${SUBTASKS_ENTRY}.`,
    );
  }
  return planned;
}

export async function importBundle(
  actor: ProblemActorContext,
  problemId: string,
  zipBuffer: Buffer,
): Promise<{ id: string; testcaseCount: number; workspaceCount: number }> {
  await assertProblemEditAccess(actor, problemId);
  await ensureProblemImageInventory(problemId);

  const parsed = await parseBundle(zipBuffer);

  if (parsed.totalBytes > PROBLEM_STORAGE_BUDGET_BYTES) {
    throw new ConflictError(
      `Bundle exceeds ${String(PROBLEM_STORAGE_BUDGET_BYTES)} bytes per-problem cap.`,
    );
  }

  const [preparedTestcases, preparedWorkspace, checkerStorage, interactorStorage] =
    await Promise.all([
      prepareTestcases(problemId, parsed.testcases),
      prepareWorkspaceFiles(problemId, parsed.workspace),
      parsed.checker
        ? putGuardedText(
            storage(),
            checkerKeyFor(problemId, randomUUID()),
            parsed.checker.content,
          )
        : Promise.resolve(null),
      parsed.interactor
        ? putGuardedText(
            storage(),
            interactorKeyFor(problemId, randomUUID()),
            parsed.interactor.content,
          )
        : Promise.resolve(null),
    ]);

  assertNoDuplicateWorkspaceFiles(preparedWorkspace);
  const subtasks = planSubtasks(preparedTestcases, parsed.subtasks);

  const result = await runTransaction(async (tx) => {
    const problem = await lockProblemForEdit(tx, actor, problemId);
    const nextBytes =
      preparedTestcases.reduce(
        (total, testcase) =>
          total + testcase.inputStorage.size + (testcase.outputStorage?.size ?? 0),
        0,
      ) +
      preparedWorkspace.reduce((total, file) => total + file.contentStorage.size, 0) +
      (checkerStorage?.size ?? 0) +
      (interactorStorage?.size ?? 0);
    await assertProblemStorageBudget(problem.id, nextBytes - problem.activeStorageBytes, tx);
    const currentCfg = parsePersistedJudgeConfig(problem.judgeConfig, problem.id);
    const [existingSets, existingWorkspace] = await Promise.all([
      testcaseSetRepo.withTx(tx).findByProblemId(problem.id),
      problemWorkspaceFileRepo.withTx(tx).findByProblemId(problem.id),
    ]);

    await testcaseSetRepo.withTx(tx).deleteByProblemId(problem.id);
    await problemWorkspaceFileRepo.withTx(tx).deleteByProblemId(problem.id);

    for (const [ordinal, subtask] of subtasks.entries()) {
      const set = await testcaseSetRepo.withTx(tx).create({
        name: subtask.name,
        description: subtask.description,
        problemId: problem.id,
        weight: subtask.weight,
        ordinal,
      });
      const rows: Prisma.TestcaseCreateManyInput[] = subtask.testcases.map((t, i) => {
        const row: Prisma.TestcaseCreateManyInput = {
          id: t.id,
          ordinal: i + 1,
          testcaseSetId: set.id,
          inputStorage: t.inputStorage,
        };
        if (t.outputStorage !== null) row.outputStorage = t.outputStorage;
        return row;
      });
      await testcaseRepo.withTx(tx).createMany(rows);
    }
    await assertInUseProblemAwardsPoints(tx, problem);

    if (preparedWorkspace.length > 0) {
      const rows: Prisma.ProblemWorkspaceFileCreateManyInput[] = preparedWorkspace.map(
        (w, i) => ({
          id: w.id,
          contentStorage: w.contentStorage,
          language: w.language,
          orderIndex: i,
          path: w.path,
          problemId: problem.id,
          visibility: "editable",
        }),
      );
      await problemWorkspaceFileRepo.withTx(tx).createMany(rows);
    }

    const interactorOrCurrentType = parsed.interactor ? "interactive" : currentCfg.type;
    const nextCfg: JudgeConfig = {
      type: parsed.checker ? "checker" : interactorOrCurrentType,
      ...(parsed.checker
        ? { checkerLanguage: parsed.checker.language }
        : { checkerLanguage: null }),
      ...(parsed.interactor
        ? {
            interactorLanguage: parsed.interactor.language,
          }
        : { interactorLanguage: null }),
      ...(currentCfg.runtime ? { runtime: currentCfg.runtime } : {}),
    };

    await problemRepo.withTx(tx).update(problem.id, {
      referenceSolutionSubmissionId: null,
      judgeConfig: nextCfg,
      checkerStorage: checkerStorage ?? Prisma.DbNull,
      interactorStorage: interactorStorage ?? Prisma.DbNull,
      activeStorageBytes: nextBytes,
      storageGeneration: { increment: 1 },
    });
    await commitStoragePointerSwap(tx, {
      added: [
        ...preparedTestcases.flatMap(({ inputStorage, outputStorage }) => [
          inputStorage,
          ...(outputStorage ? [outputStorage] : []),
        ]),
        ...preparedWorkspace.map(({ contentStorage }) => contentStorage),
        ...[checkerStorage, interactorStorage].filter(
          (pointer): pointer is StorageObjectPointer => pointer !== null,
        ),
      ],
      removed: [
        ...existingSets.flatMap(({ testcases }) =>
          testcases.flatMap((testcase) => [
            assertStorageObjectPointer(testcase.inputStorage),
            ...(testcase.outputStorage === null
              ? []
              : [assertStorageObjectPointer(testcase.outputStorage)]),
            ...Object.values((testcase.inputFileStorage ?? {}) as Record<string, unknown>).map(
              (pointer) => assertStorageObjectPointer(pointer),
            ),
          ]),
        ),
        ...existingWorkspace.map(({ contentStorage }) =>
          assertStorageObjectPointer(contentStorage),
        ),
        ...[problem.checkerStorage, problem.interactorStorage]
          .filter((pointer) => pointer !== null)
          .map((pointer) => assertStorageObjectPointer(pointer)),
      ],
    });

    return {
      id: problem.id,
      testcaseCount: preparedTestcases.length,
      workspaceCount: preparedWorkspace.length,
    };
  });

  return result;
}

async function putGuardedText(
  client: Parameters<typeof putImmutableText>[0],
  key: string,
  content: string,
): Promise<StorageObjectPointer> {
  const pointer = storagePointerFor(key, Buffer.from(content, "utf8"));
  await guardStorageObjectWrites([pointer]);
  await putImmutableText(client, key, content);
  return pointer;
}

export async function exportBundle(
  actor: ProblemActorContext,
  problemId: string,
): Promise<ReadableStream<Uint8Array>> {
  await assertProblemEditAccess(actor, problemId);

  const problem = await problemRepo.findById(problemId);
  if (!problem) {
    throw new Error(`Problem disappeared after edit-access check: ${problemId}`);
  }

  assertProblemOwnership(problem, actor);

  const [sets, workspaceFiles] = await Promise.all([
    testcaseSetRepo.findByProblemId(problemId),
    problemWorkspaceFileRepo.findByProblemId(problemId),
  ]);

  const flatTestcases = sets.flatMap((set) => set.testcases);
  let nextCase = 0;
  const subtasks: ProblemBundleSubtasks = sets
    .filter((set) => set.testcases.length > 0)
    .map((set) => ({
      description: set.description,
      weight: set.weight,
      cases: set.testcases.map(() => nextCase++),
    }));

  const cfg = parsePersistedJudgeConfig(problem.judgeConfig, problem.id);

  const archive = new ZipArchive({ zlib: { level: 9 } });
  const passthrough = new PassThrough();
  archive.pipe(passthrough);

  void (async () => {
    try {
      const client = storage();
      for (const [i, tc] of flatTestcases.entries()) {
        const input = await getVerifiedText(
          client,
          assertStorageObjectPointer(tc.inputStorage),
        );
        archive.append(input, { name: `testcases/${String(i)}/input.txt` });
        if (tc.outputStorage) {
          const answer = await getVerifiedText(
            client,
            assertStorageObjectPointer(tc.outputStorage),
          );
          archive.append(answer, { name: `testcases/${String(i)}/answer.txt` });
        }
      }
      if (subtasks.length > 0) {
        archive.append(`${JSON.stringify(subtasks, null, 2)}\n`, { name: SUBTASKS_ENTRY });
      }
      for (const w of workspaceFiles) {
        const content = await getVerifiedText(
          client,
          assertStorageObjectPointer(w.contentStorage),
        );
        archive.append(content, { name: `workspace/${w.path}` });
      }
      if (problem.checkerStorage && cfg.checkerLanguage) {
        const body = await getVerifiedText(
          client,
          assertStorageObjectPointer(problem.checkerStorage),
        );
        const ext = cfg.checkerLanguage === "python" ? "py" : "cpp";
        archive.append(body, { name: `checker.${ext}` });
      }
      if (problem.interactorStorage && cfg.interactorLanguage) {
        const body = await getVerifiedText(
          client,
          assertStorageObjectPointer(problem.interactorStorage),
        );
        const ext = cfg.interactorLanguage === "python" ? "py" : "cpp";
        archive.append(body, { name: `interactor.${ext}` });
      }
      await archive.finalize();
    } catch (err) {
      const wrapped = err instanceof Error ? err : new Error(String(err));
      archive.destroy(wrapped);
      passthrough.destroy(wrapped);
    }
  })();

  return Readable.toWeb(passthrough) as ReadableStream<Uint8Array>;
}
