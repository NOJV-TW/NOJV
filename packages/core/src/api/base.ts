import { oc } from "@orpc/contract";
import { z } from "zod";

export interface ApiMeta {
  credentials: boolean;
  anonymous: boolean;
  rateLimit: "standard" | "draft";
}

const session: ApiMeta = { credentials: false, anonymous: false, rateLimit: "standard" };

export const op = oc.$meta<ApiMeta>(session);
export const cli = op.meta({ ...session, credentials: true });
export const anonymous = op.meta({ ...session, anonymous: true });
export const draft = op.meta({ ...session, rateLimit: "draft" });

export const isoDate = z.iso.datetime();
export const idParam = z.object({ id: z.string().trim().min(1).max(128) });
export const limitParam = z.coerce.number().int().min(1).max(100).optional();
export const cursorParam = z.string().trim().min(1).max(128).optional();

export function page<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}
