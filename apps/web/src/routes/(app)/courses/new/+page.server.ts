import { courseCreateSchema } from "@nojv/core";
import { canCreateCourse, courseDomain } from "@nojv/application";
import { fail, redirect } from "@sveltejs/kit";
import { message, superValidate } from "sveltekit-superforms";
import { zod4 } from "sveltekit-superforms/adapters";

import type { Actions, PageServerLoad } from "./$types";
import { requireAuth } from "#lib/server/auth.js";
import { classifyRequestError } from "#lib/server/shared/handle-action-error.js";
import { withAction } from "#lib/server/shared/action-handlers.js";

const { createCourseRecord } = courseDomain;

export const load: PageServerLoad = async (event) => {
  const actor = requireAuth(event);
  if (!canCreateCourse(actor.platformRole)) {
    redirect(303, "/courses");
  }
  const [form, sources] = await Promise.all([
    superValidate(zod4(courseCreateSchema)),
    courseDomain.listCopySources(actor),
  ]);
  return { form, sources };
};

export const actions = {
  default: withAction(async (event) => {
    const actor = requireAuth(event);
    const form = await superValidate(event, zod4(courseCreateSchema));
    if (!form.valid) return fail(400, { form });

    let createdCourseId: string;
    try {
      const { course } = await createCourseRecord(actor, form.data);
      createdCourseId = course.id;
    } catch (err) {
      const classified = classifyRequestError(err, event);
      return message(
        form,
        { kind: "error", text: classified.message },
        { status: classified.status },
      );
    }

    redirect(303, `/courses/${createdCourseId}`);
  }),
} satisfies Actions;
