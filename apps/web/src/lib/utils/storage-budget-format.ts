const UNITS = ["KB", "MB", "GB"];

export function formatBudget(used: number, limit: number): string {
  return `${formatBytes(used)} / ${formatBytes(limit)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : value.toFixed(0)} ${UNITS[unit] ?? ""}`;
}
