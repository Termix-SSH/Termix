/**
 * Values that are only good for a while: caches, one time codes, tickets.
 * An expired value is never given out, and none is kept for long: adding one
 * drops the expired ones, and the oldest when there are too many.
 */
export class ExpiringMap<V, K = string> {
  private readonly entries = new Map<K, { value: V; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly max = Number.POSITIVE_INFINITY,
  ) {}

  get size(): number {
    return this.entries.size;
  }

  set(key: K, value: V, { ttlMs = this.ttlMs, now = Date.now() } = {}): void {
    this.entries.delete(key);
    for (const [old, entry] of this.entries) {
      // The oldest come first, so the first good one ends the search.
      if (entry.expiresAt > now && this.entries.size < this.max) break;
      this.entries.delete(old);
    }
    this.entries.set(key, { value, expiresAt: now + ttlMs });
  }

  get(key: K, now = Date.now()): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt > now) return entry.value;
    this.entries.delete(key);
    return undefined;
  }

  /** For what works once: the value, and it is gone after this. */
  take(key: K, now = Date.now()): V | undefined {
    const value = this.get(key, now);
    this.entries.delete(key);
    return value;
  }

  /** The values that still count, oldest first. */
  values(now = Date.now()): V[] {
    return [...this.entries.values()]
      .filter((entry) => entry.expiresAt > now)
      .map((entry) => entry.value);
  }

  /** Drops what expired, for values that must not wait for the next set. */
  sweep(now = Date.now()): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }

  delete(key: K): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}
