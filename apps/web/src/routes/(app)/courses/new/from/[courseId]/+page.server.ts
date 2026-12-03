import { copyCourseSchema } from "@nojv/core";
import { courseDomain, ConflictError } from "@nojv/application";
import { fail, redirect } from "@sveltejs/kit";
import { m } from "#lib/paraglide/messages.js";
import { requireAuth } from "#lib/server/auth.js";
import { withAction } from "#lib/server/shared/action-handlers.js";
import { handleLoad } from "#lib/server/shared/load-wrapper.js";
import { taipeiWallDate } from "#lib/utils/taipei-time.js";
import type { Actions, PageServerLoad, PageServerLoadEvent } from "./$types";

export const load: PageServerLoad = handleLoad(async (event: PageServerLoadEvent) => {
  const preview = await courseDomain.getCopyCoursePreview(
    requireAuth(event),
    event.params.courseId,
  );
  const first = preview.activities[0];
  return {
    preview,
    sourceStart: taipeiWallDate(first ? new Date(first.start) : new Date())
      .toISOString()
      .slice(0, 10),
  };
});

export const actions = {
  default: withAction(async (event) => {
    const actor = requireAuth(event);
    const raw = await event.request.formData();
    const adjustments = Object.fromEntries(
      Array.from(raw.entries())
        .filter(([key]) => key.startsWith("adjust:"))
        .map(([key, value]) => [key.slice(7), Number(value)]),
    );
    const parsed = copyCourseSchema.safeParse({ ...Object.fromEntries(raw), adjustments });
    if (!parsed.success) return fail(400, { error: m.rollover_invalid() });
    let newCourseId: string;
    try {
      ({ newCourseId } = await courseDomain.copyCourse(
        actor,
        event.params.courseId,
        parsed.data,
      ));
    } catch (error) {
      if (error instanceof ConflictError) return fail(409, { error: m.rollover_changed() });
      throw error;
    }
    redirect(303, `/courses/${newCourseId}`);
  }),
} satisfies Actions;
