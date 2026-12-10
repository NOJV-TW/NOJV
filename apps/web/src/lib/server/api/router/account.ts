import {
  adminAccessPrincipal,
  exitAdminMode,
  getSecurityFactorState,
  grantAdminMode,
  hasTokenPageMfa,
  HttpError,
  securityGenerationProof,
  userDomain,
  ValidationError,
} from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";
import { resolveImageUpload } from "#lib/server/image-upload.js";
import { detectImageMime } from "#lib/server/shared/file-validation.js";
import { deleteAvatar, MAX_AVATAR_BYTES, uploadAvatar } from "#lib/server/storage/avatar.js";
import { uploadUserContentImage } from "#lib/server/storage/user-content-image.js";

import { api } from "../procedure";

const a = api.account;

export const account = {
  setAvatar: a.setAvatar.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { file } = input;
    if (file.type !== "image/webp") throw new ValidationError("Avatars must be webp.");
    if (file.size > MAX_AVATAR_BYTES) throw new ValidationError("File too large.");
    const buffer = Buffer.from(await file.arrayBuffer());
    if (detectImageMime(buffer) !== "image/webp") {
      throw new ValidationError("Avatars must be webp.");
    }
    const { url } = await uploadAvatar(actor, buffer);
    return { image: url };
  }),
  deleteAvatar: a.deleteAvatar.handler(async ({ context }) => {
    await deleteAvatar(requireApiAuth(context.event));
  }),
  claimOnboardingTour: a.claimOnboardingTour.handler(async ({ context }) => {
    requireApiAuth(context.event);
    const user = context.event.locals.sessionUser;
    if (!user || user.platformRole === "admin") return { show: false };
    return { show: await userDomain.claimOnboardingTour(user.id, user.platformRole) };
  }),
  cliAccess: a.cliAccess.handler(async ({ context }) => {
    requireApiAuth(context.event);
    const { session, sessionUser } = context.event.locals;
    if (!session?.id || !sessionUser) {
      throw new HttpError("Session authentication is required.", 401);
    }
    if (!(await getSecurityFactorState(sessionUser.id))?.hasSecurityFactor) {
      return { setupRequired: true, verificationRequired: false };
    }
    const unlocked = await hasTokenPageMfa(session.id, securityGenerationProof(sessionUser));
    return { setupRequired: false, verificationRequired: !unlocked };
  }),
  setAdminMode: a.setAdminMode.handler(async ({ context, input }) => {
    requireApiAuth(context.event);
    const { session, sessionUser } = context.event.locals;
    if (!session?.id || !sessionUser) throw new HttpError("No active session.", 401);
    if (sessionUser.isSuperAdmin) {
      throw new HttpError("Super admins do not use Admin mode.", 403);
    }
    if (!input.active) {
      await exitAdminMode(session.id);
      return { active: false };
    }
    if (sessionUser.platformRole !== "admin") {
      throw new HttpError("Admin mode is not available for this account.", 403);
    }
    if (!(await grantAdminMode(session.id, adminAccessPrincipal(sessionUser)))) {
      return { active: false, verificationRequired: true };
    }
    return { active: true };
  }),
  uploadImage: a.uploadImage.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const { buffer, contentType } = await resolveImageUpload(input, context.event.url.hostname);
    const url = await uploadUserContentImage(actor.userId, buffer, contentType);
    return { headers: { location: url }, body: { url } };
  }),
};
