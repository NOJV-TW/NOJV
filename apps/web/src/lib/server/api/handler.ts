import { OpenAPIHandler } from "@orpc/openapi/fetch";
import type { RequestEvent } from "@sveltejs/kit";
import { allowedMethods, API_PREFIX, findApiOperation } from "@nojv/core/api";
import { MAX_SUBMISSION_BODY_BYTES } from "@nojv/core";
import { problemDomain } from "@nojv/application";

import { MAX_IMAGE_UPLOAD_BODY_BYTES } from "#lib/server/image-upload.js";
import { MAX_AVATAR_BYTES } from "#lib/server/storage/avatar.js";
import { MAX_BUNDLE_UPLOAD_BYTES } from "#lib/server/problem-bundle.js";
import { requireApiAuth } from "#lib/server/auth.js";
import { errorResponse, JSON_BODY_LIMIT_BYTES } from "#lib/server/shared/api-handler.js";

import { problemResponse } from "./problem";
import { gate } from "./procedure";
import { router } from "./router";
import { streamedDownloads } from "./router/problems";

const MB = 1024 * 1024;

const BODY_LIMITS: Record<string, number> = {
  "submissions.create": MAX_SUBMISSION_BODY_BYTES,
  "drafts.save": MAX_SUBMISSION_BODY_BYTES,
  "account.setAvatar": MAX_AVATAR_BYTES + 64 * 1024,
  "account.uploadImage": MAX_IMAGE_UPLOAD_BODY_BYTES,
};

const PROBLEM_BODY_LIMITS: Record<string, number> = {
  "problems.update": 2 * MB,
  "problems.setJudgeConfig": 11 * MB,
  "problems.setChecker": 6 * MB,
  "problems.setInteractor": 6 * MB,
  "problems.setWorkspace": 20 * MB,
  "problems.createTestcaseSet": MAX_BUNDLE_UPLOAD_BYTES,
  "problems.updateTestcase": 3 * MB,
  "problems.importBundle": MAX_BUNDLE_UPLOAD_BYTES,
  "problems.uploadImage": MAX_IMAGE_UPLOAD_BODY_BYTES,
};

const handler = new OpenAPIHandler(router);

const tooLarge = () => problemResponse(413, "Request body too large.");

function limitBody(
  request: Request,
  maxBytes: number,
): Response | { request: Request; overflowed: () => boolean } {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return tooLarge();
  if (!request.body) return { request, overflowed: () => false };
  let received = 0;
  const counted = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBytes) controller.error(new Error("Request body too large."));
        else controller.enqueue(chunk);
      },
    }),
  );
  return {
    request: new Request(request, { body: counted, duplex: "half" } as RequestInit),
    overflowed: () => received > maxBytes,
  };
}

const problemIdOf = (event: RequestEvent) => event.url.pathname.split("/")[3] ?? "";

async function streamDownload(
  event: RequestEvent,
  download: (typeof streamedDownloads)[string],
): Promise<Response> {
  try {
    const { fileName, body } = await download(requireApiAuth(event), problemIdOf(event));
    return new Response(body, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${fileName}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error, event);
  }
}

export async function handleApiRequest(event: RequestEvent): Promise<Response> {
  const operation = findApiOperation(event.request.method, event.url.pathname);
  if (!operation) {
    const methods = allowedMethods(event.url.pathname);
    if (methods.length > 0) {
      return problemResponse(405, "Method not allowed.", {}, { allow: methods.join(", ") });
    }
    return problemResponse(404, "No such API operation.");
  }
  const refused = await gate(event, operation.meta);
  if (refused) return refused;
  const download = streamedDownloads[operation.key];
  if (download) return streamDownload(event, download);
  const problemLimit = PROBLEM_BODY_LIMITS[operation.key];
  if (problemLimit) {
    try {
      await problemDomain.assertProblemEditAccess(requireApiAuth(event), problemIdOf(event));
    } catch (error) {
      return errorResponse(error, event);
    }
  }
  const limited = limitBody(
    event.request,
    problemLimit ?? BODY_LIMITS[operation.key] ?? JSON_BODY_LIMIT_BYTES,
  );
  if (limited instanceof Response) return limited;

  const { matched, response } = await handler.handle(limited.request, {
    prefix: API_PREFIX,
    context: { event },
  });
  if (!matched) return problemResponse(404, "No such API operation.");
  if (limited.overflowed()) return tooLarge();
  if (!response.headers.has("cache-control")) {
    response.headers.set("cache-control", "private, no-store");
  }
  if (response.status < 400) return response;

  const raw = (await response.json().catch(() => ({}))) as {
    message?: string;
    data?: Record<string, unknown>;
  };
  const { status } = response;
  const message = raw.message ?? "Request failed.";
  const data = { ...raw.data };
  if (status === 400 && !data.code) data.code = "invalid_request";
  return problemResponse(status, message, data);
}
