export function positiveInt(value: unknown): number | null {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function idList(value: unknown): number[] {
  return Array.isArray(value)
    ? value.map(positiveInt).filter((id): id is number => id !== null)
    : [];
}
