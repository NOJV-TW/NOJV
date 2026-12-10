import type { NojvClient } from "./client";
import type { Context } from "./command";
import { UsageError } from "./errors";

export interface ProblemContext {
  type: "assignment" | "exam" | "contest";
  id: string;
}

interface ContextProblem {
  problemId: string;
  letter: string;
  displayId: number | null;
}

export const letter = (ordinal: number) => String.fromCharCode(64 + ordinal);

export function contextProblems(
  client: NojvClient,
  context: { type: "assignment" | "exam"; id: string },
): Promise<{ courseId: string; problems: ContextProblem[] }>;
export function contextProblems(
  client: NojvClient,
  context: ProblemContext,
): Promise<{ courseId: string | null; problems: ContextProblem[] }>;
export async function contextProblems(
  client: NojvClient,
  context: ProblemContext,
): Promise<{ courseId: string | null; problems: ContextProblem[] }> {
  if (context.type === "contest") {
    const contest = await client.contests.get({ id: context.id });
    return {
      courseId: null,
      problems: (contest.problems ?? []).map((p) => ({
        problemId: p.id,
        letter: letter(p.ordinal),
        displayId: null,
      })),
    };
  }
  const detail =
    context.type === "assignment"
      ? await client.assignments.get({ assignmentId: context.id })
      : await client.exams.get({ examId: context.id });
  return { courseId: detail.courseId, problems: detail.problems };
}

export function findProblem(
  problems: ContextProblem[],
  ref: string,
  context: ProblemContext,
): string {
  const match = problems.find(
    (p) =>
      p.letter.toLowerCase() === ref.toLowerCase() ||
      p.problemId === ref ||
      String(p.displayId) === ref,
  );
  if (!match) {
    throw new UsageError(
      `No problem "${ref}" in ${context.type} ${context.id}. Use its letter, problem id or display id.`,
    );
  }
  return match.problemId;
}

export async function resolveProblemRef(
  client: NojvClient,
  ref: string,
  scope?: ProblemContext,
): Promise<{ problemId: string; context: ProblemContext | undefined }> {
  const slash = ref.indexOf("/");
  let context = scope;
  let key = ref;
  if (slash > 0) {
    const id = ref.slice(0, slash);
    if (scope && scope.id !== id) {
      throw new UsageError(`${ref} names ${id}, but the ${scope.type} given is ${scope.id}.`);
    }
    context = { type: scope?.type ?? "assignment", id };
    key = ref.slice(slash + 1);
  }
  if (!context) return { problemId: ref, context: undefined };
  const { problems } = await contextProblems(client, context);
  return { problemId: findProblem(problems, key, context), context };
}

export async function problemArg(ctx: Context, ref: string): Promise<string> {
  return ref.includes("/") ? (await resolveProblemRef(await ctx.client(), ref)).problemId : ref;
}
