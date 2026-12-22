/** A fixed window per key, for what anyone with a link can call. */
export function createRateLimiter(options: {
  windowMs: number;
  maxAttempts: number;
}) {
  const attempts = new Map<string, { count: number; windowStart: number }>();

  const current = (key: string) => {
    const entry = attempts.get(key);
    return entry && Date.now() - entry.windowStart <= options.windowMs
      ? entry
      : undefined;
  };

  return {
    /** Counts an attempt and says whether this key is over the limit. */
    hit(key: string): boolean {
      const entry = current(key);
      if (entry) {
        entry.count += 1;
        return entry.count > options.maxAttempts;
      }
      if (attempts.size > 5000) {
        for (const old of attempts.keys()) {
          if (!current(old)) attempts.delete(old);
        }
      }
      attempts.set(key, { count: 1, windowStart: Date.now() });
      return false;
    },
    /** Takes one attempt back. */
    forgive(key: string): void {
      const entry = current(key);
      if (entry) entry.count -= 1;
    },
  };
}
