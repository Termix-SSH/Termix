/**
 * Bytes per second between two samples. The stored network numbers are
 * counters since boot, so a rate needs both. Null after a counter reset.
 */
export function netRate(
  previous: number | null | undefined,
  current: number | null | undefined,
  seconds: number,
): number | null {
  if (previous == null || current == null || !(seconds >= 0.5)) return null;
  const delta = current - previous;
  return delta < 0 ? null : delta / seconds;
}
