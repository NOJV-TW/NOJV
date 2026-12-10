export const CLIENT_HEADER = "x-nojv-client";
export const MIN_CLIENT_VERSION = "0.1.0";
export const UNRELEASED_CLIENT_VERSION = "0.0.0";

export function parseClientHeader(
  value: string | null,
): { name: string; version: string } | null {
  const match = /^([a-z][a-z0-9-]{0,31})\/(\d+\.\d+\.\d+)(?:[-+][\w.-]+)?$/.exec(
    value?.trim() ?? "",
  );
  const [, name, version] = match ?? [];
  if (!name || !version) return null;
  return { name, version };
}

export function isClientVersionSupported(
  version: string,
  minimum = MIN_CLIENT_VERSION,
): boolean {
  if (version === UNRELEASED_CLIENT_VERSION) return true;
  const a = version.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}
