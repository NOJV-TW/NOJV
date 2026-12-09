import { oc } from "@orpc/contract";
import { z } from "zod";

export interface ApiMeta {
  credentials: boolean;
  public: boolean;
}

export const op = oc.$meta<ApiMeta>({ credentials: false, public: false });
export const cli = op.meta({ credentials: true, public: false });

export const isoDate = z.iso.datetime();
export const idParam = z.object({ id: z.string().trim().min(1).max(128) });
export const limitParam = z.coerce.number().int().min(1).max(100).optional();
export const cursorParam = z.string().trim().min(1).max(128).optional();

export function page<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}
