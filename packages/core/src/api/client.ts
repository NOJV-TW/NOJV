export const CLIENT_HEADER = "x-nojv-client";
export const MIN_CLIENT_VERSION = "0.1.0";

export type ClientKind = "cli" | "sdk";

export function parseClientHeader(
  value: string | null,
): { kind: ClientKind; version: string } | null {
  const match = /^(cli|sdk)\/(\d+\.\d+\.\d+)(?:[-+][\w.-]+)?$/.exec(value?.trim() ?? "");
  const [, kind, version] = match ?? [];
  if (!kind || !version) return null;
  return { kind: kind as ClientKind, version };
}

export function isClientVersionSupported(
  version: string,
  minimum = MIN_CLIENT_VERSION,
): boolean {
  const a = version.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}
