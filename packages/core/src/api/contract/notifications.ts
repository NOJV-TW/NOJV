import { z } from "zod";

import { cli, cursorParam, idParam, isoDate, limitParam, page } from "../base";

export const notificationSchema = z.object({
  id: z.string(),
  type: z.string(),
  params: z.record(z.string(), z.unknown()),
  linkUrl: z.string().nullable(),
  readAt: isoDate.nullable(),
  createdAt: isoDate,
});

const tags = ["Notifications"];

export const notifications = {
  list: cli
    .route({ method: "GET", path: "/notifications", tags, summary: "List notifications" })
    .input(z.object({ limit: limitParam, cursor: cursorParam }))
    .output(page(notificationSchema).extend({ unreadCount: z.number().int() })),
  unreadCount: cli
    .route({
      method: "GET",
      path: "/notifications/unread-count",
      tags,
      summary: "Count unread notifications",
    })
    .output(z.object({ count: z.number().int() })),
  markAllRead: cli
    .route({
      method: "PATCH",
      path: "/notifications",
      tags,
      summary: "Mark every notification read",
    })
    .input(z.object({ read: z.literal(true) }))
    .output(z.object({ updated: z.number().int() })),
  deleteRead: cli
    .route({
      method: "DELETE",
      path: "/notifications",
      tags,
      summary: "Delete read notifications",
      successStatus: 204,
    })
    .input(z.object({ status: z.literal("read") })),
  markRead: cli
    .route({
      method: "PATCH",
      path: "/notifications/{id}",
      tags,
      summary: "Mark one notification read",
    })
    .input(idParam.extend({ read: z.literal(true) }))
    .output(z.object({ updated: z.number().int() })),
  delete: cli
    .route({
      method: "DELETE",
      path: "/notifications/{id}",
      tags,
      summary: "Delete one notification",
      successStatus: 204,
    })
    .input(idParam),
};
