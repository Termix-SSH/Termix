/**
 * Timestamp columns are stored as text defaulting to `CURRENT_TIMESTAMP`, which
 * every supported engine writes as `YYYY-MM-DD HH:MM:SS` in UTC. That format
 * sorts lexicographically in time order, so retention cutoffs can be plain
 * string comparisons.
 *
 * Computing the cutoff here rather than with `datetime('now', ?)` keeps the
 * queries free of engine-specific date functions.
 */
export function sqlTimestampDaysAgo(
  days: number,
  now: Date = new Date(),
): string {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return formatSqlTimestamp(cutoff);
}

export function formatSqlTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

/**
 * A stored timestamp as ISO text. It has no zone of its own, so parsing it
 * directly would read it in the server's time zone.
 */
export function sqlTimestampToIso(value: string): string {
  const parsed = parseUtc(value);
  return parsed ? parsed.toISOString() : value;
}

/**
 * A time someone filters by, in the stored format. Text without a zone is
 * UTC. Comparing ISO text with stored values as it is would sort the "T"
 * after the space and drop rows from the same day.
 */
export function toSqlTimestamp(value: string): string {
  const parsed = parseUtc(value);
  return parsed ? formatSqlTimestamp(parsed) : value;
}

function parseUtc(value: string): Date | null {
  const text = value.trim().replace(" ", "T");
  const zoned = !text.includes("T") || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text);
  const parsed = new Date(zoned ? text : `${text}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
