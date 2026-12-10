import { z } from "zod";
import { advancedConfigSchema, requiredPathsSchema, type AdvancedConfig } from "@nojv/core";
import { problemDomain, registryDomain } from "@nojv/application";
import type { CompletedActorContext } from "./auth";
import { getWebEnv } from "./env";

export function allowedImageRegistries(): string[] {
  const webEnv = getWebEnv();
  const configured = webEnv.ADVANCED_IMAGE_ALLOWED_REGISTRIES.split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const host = webEnv.REGISTRY_PUBLIC_HOST.trim();
  return host && !configured.includes(host) ? [host, ...configured] : configured;
}

interface AdvancedImageConfigValidationContext {
  allowAnyPlatformRegistryNamespace: boolean;
  platformRegistryHost: string;
  platformRegistryNamespace: string | null;
  existingImageRefs?: readonly string[];
}

function pinnedImageRefSchema(context: AdvancedImageConfigValidationContext) {
  return z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(
      /^\S+@sha256:[0-9a-f]{64}$/,
      "Image references must be digest-pinned (…@sha256:<64 hex chars>).",
    )
    .superRefine((ref, ctx) => {
      const name = ref.slice(0, ref.indexOf("@"));
      const host = name.split("/")[0] ?? "";
      const registries = allowedImageRegistries();
      if (!registries.includes(host)) {
        ctx.addIssue({
          code: "custom",
          message: `Image registry "${host}" is not allowed. Allowed registries: ${registries.join(", ")}.`,
        });
        return;
      }

      const platformHost = context.platformRegistryHost.trim();
      if (
        platformHost === "" ||
        host !== platformHost ||
        context.allowAnyPlatformRegistryNamespace
      ) {
        return;
      }

      if (context.existingImageRefs?.includes(ref)) return;

      const namespace = context.platformRegistryNamespace;
      if (!namespace) {
        ctx.addIssue({
          code: "custom",
          message: "Generate a registry push account before using platform registry images.",
        });
        return;
      }

      if (!name.startsWith(`${platformHost}/t/${namespace}/`)) {
        ctx.addIssue({
          code: "custom",
          message: `Platform registry images must be under your t/${namespace}/ namespace.`,
        });
      }
    });
}

export function createAdvancedImageConfigInputSchema(
  context: AdvancedImageConfigValidationContext,
) {
  const imageRef = pinnedImageRefSchema(context);
  return z
    .object({
      runImageRef: imageRef,
      gradeImageRef: imageRef,
      networkMode: z.enum(["none", "service"]).default("none"),
      serviceImageRef: imageRef.optional(),
      maxScore: z.coerce.number().int().min(1).max(100_000).default(100),
      requiredPaths: requiredPathsSchema,
    })
    .superRefine((value, ctx) => {
      if (value.networkMode === "service" && value.serviceImageRef === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["serviceImageRef"],
          message: "Service mode requires a service image reference.",
        });
      }
    });
}

type AdvancedImageConfigInput = z.infer<
  ReturnType<typeof createAdvancedImageConfigInputSchema>
>;

export function buildAdvancedConfigFromInput(input: AdvancedImageConfigInput): AdvancedConfig {
  const network: AdvancedConfig["network"] =
    input.networkMode === "service" && input.serviceImageRef !== undefined
      ? {
          mode: "service",
          service: { imageRef: input.serviceImageRef, imageSource: "registry" },
        }
      : { mode: "none" };

  return {
    run: { imageRef: input.runImageRef, imageSource: "registry" },
    grade: { imageRef: input.gradeImageRef, imageSource: "registry" },
    network,
    maxScore: input.maxScore,
  };
}

export async function applyAdvancedImageConfig(
  actor: CompletedActorContext,
  problemId: string,
  input: unknown,
): Promise<{ error: string } | null> {
  const registryCredential = await registryDomain.getRegistryCredentialStatus(actor.userId);
  const currentProblem = await problemDomain.getProblemRowById(problemId);
  const currentConfig = advancedConfigSchema.safeParse(currentProblem?.advancedConfig);
  const existingImageRefs = currentConfig.success
    ? [
        currentConfig.data.run.imageRef,
        currentConfig.data.grade.imageRef,
        ...(currentConfig.data.network.service
          ? [currentConfig.data.network.service.imageRef]
          : []),
      ]
    : [];
  const parsed = createAdvancedImageConfigInputSchema({
    allowAnyPlatformRegistryNamespace: actor.platformRole === "admin",
    platformRegistryHost: getWebEnv().REGISTRY_PUBLIC_HOST,
    platformRegistryNamespace: registryCredential?.username ?? null,
    existingImageRefs,
  }).safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues.map((issue) => issue.message).join(" ") };
  }

  await problemDomain.updateAdvancedJudgeConfiguration(actor, problemId, {
    config: buildAdvancedConfigFromInput(parsed.data),
    requiredPaths: parsed.data.requiredPaths,
    retainedImageRefs: [
      parsed.data.runImageRef,
      parsed.data.gradeImageRef,
      parsed.data.serviceImageRef,
    ].filter((ref): ref is string => ref !== undefined && existingImageRefs.includes(ref)),
  });
  return null;
}
