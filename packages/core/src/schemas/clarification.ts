import { z } from "zod";

export const clarificationContextSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("assignment"), assignmentId: z.string().min(1) }),
  z.object({ type: z.literal("exam"), examId: z.string().min(1) }),
  z.object({ type: z.literal("contest"), contestId: z.string().min(1) }),
]);

export const clarificationCreateSchema = z.object({
  context: clarificationContextSchema,
  problemId: z.string().min(1).optional().nullable(),
  questionText: z.string().min(10).max(1000),
});

export const clarificationTemplateSchema = z.enum(["noComment", "readProblem", "yes", "no"]);

export const clarificationTemplateText: Record<
  z.infer<typeof clarificationTemplateSchema>,
  string
> = {
  noComment: "No comment.",
  readProblem: "Please re-read the problem statement.",
  yes: "Yes.",
  no: "No.",
};
