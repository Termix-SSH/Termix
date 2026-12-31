/** Waits no longer than this, unless the tunnel's own pause is longer. */
const LONGEST_PAUSE_MS = 60_000;

/** The pause before a tunnel's nth new try, twice as long each time. */
export function retryPause(intervalMs: number, attempt: number): number {
  const base = intervalMs || 5000;
  return Math.min(
    base * 2 ** (attempt - 1),
    Math.max(base, LONGEST_PAUSE_MS),
  );
}
