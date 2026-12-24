export function readNum(s: string, min: number, max: number): number | null | undefined {
  if (!s.trim()) return undefined;
  const v = Number(s);
  return isFinite(v) && v >= min && v <= max ? v : null;
}
