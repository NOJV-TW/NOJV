import { isContractProcedure, type AnyContractRouter } from "@orpc/contract";

import type { ApiMeta } from "./base";
import { contract } from "./contract";

export const API_PREFIX = "/api";

export interface ApiOperation {
  key: string;
  method: string;
  path: string;
  meta: ApiMeta;
}

function collect(router: AnyContractRouter, trail: string[], out: ApiOperation[]): void {
  if (isContractProcedure(router)) {
    const { route } = router["~orpc"];
    const meta = router["~orpc"].meta as ApiMeta;
    out.push({
      key: trail.join("."),
      method: route.method ?? "POST",
      path: `${API_PREFIX}${route.path ?? ""}`,
      meta,
    });
    return;
  }
  for (const [name, child] of Object.entries(router)) {
    collect(child as AnyContractRouter, [...trail, name], out);
  }
}

export const apiOperations: readonly ApiOperation[] = (() => {
  const out: ApiOperation[] = [];
  collect(contract, [], out);
  return out;
})();

function matches(template: string, path: string): boolean {
  const a = template.split("/");
  const b = path.split("/");
  return a.length === b.length && a.every((part, i) => part.startsWith("{") || part === b[i]);
}

export function findApiOperation(method: string, path: string): ApiOperation | undefined {
  const candidates = apiOperations.filter(
    (op) => op.method === method && matches(op.path, path),
  );
  return candidates.find((op) => !op.path.includes("{")) ?? candidates[0];
}

export function allowedMethods(path: string): string[] {
  return [
    ...new Set(apiOperations.filter((op) => matches(op.path, path)).map((op) => op.method)),
  ];
}
