export function formatMemoryKb(kb: number): string {
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${String(kb)} KB`;
}
