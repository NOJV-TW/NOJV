import { z } from "zod";

import { cli, isoDate, page } from "../base";

export const upcomingItemSchema = z.object({
  id: z.string(),
  type: z.enum(["assignment", "exam", "contest"]),
  title: z.string(),
  courseTitle: z.string().nullable(),
  opensAt: isoDate,
  closesAt: isoDate,
  dueAt: isoDate.nullable(),
});

export const upcoming = {
  list: cli
    .route({
      method: "GET",
      path: "/upcoming",
      tags: ["Account"],
      summary: "Assignments, exams and contests that are open or about to open",
    })
    .output(page(upcomingItemSchema)),
};
