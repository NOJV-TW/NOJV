import { notificationDomain } from "@nojv/application";

import { requireApiAuth } from "#lib/server/auth.js";

import { api } from "../procedure";

const n = api.notifications;

export const notifications = {
  list: n.list.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    const limit = input.limit ?? 20;
    const [rows, unreadCount] = await Promise.all([
      notificationDomain.listRecent(actor.userId, limit + 1, input.cursor),
      notificationDomain.countUnread(actor.userId),
    ]);
    const items = rows.slice(0, limit);
    return {
      items: items.map((row) => ({
        id: row.id,
        type: row.type,
        params: (row.params ?? {}) as Record<string, unknown>,
        linkUrl: row.linkUrl,
        readAt: row.readAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null,
      unreadCount,
    };
  }),
  unreadCount: n.unreadCount.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    return { count: await notificationDomain.countUnread(actor.userId) };
  }),
  markAllRead: n.markAllRead.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    return { updated: await notificationDomain.markAllAsRead(actor.userId) };
  }),
  deleteRead: n.deleteRead.handler(async ({ context }) => {
    const actor = requireApiAuth(context.event);
    await notificationDomain.deleteAll(actor.userId, { onlyRead: true });
  }),
  markRead: n.markRead.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    return { updated: await notificationDomain.markAsRead(actor.userId, input.id) };
  }),
  delete: n.delete.handler(async ({ context, input }) => {
    const actor = requireApiAuth(context.event);
    await notificationDomain.deleteOne(actor.userId, input.id);
  }),
};
