/** Answers of host reads kept in memory, for resources.ts and the gate. */

interface CacheEntry {
  value: unknown;
  error?: string;
  fetchedAt: number;
}

export const cache = new Map<string, CacheEntry>();

const MAX_ENTRIES = 20_000;

function stableSerialize(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return "";
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableSerialize(v)}`).join(",")}}`;
}

export function cacheKey(
  userId: string,
  actionId: string,
  hostId: number,
  input?: Record<string, unknown>,
): string {
  const inputKey = stableSerialize(input);
  return inputKey
    ? `${userId}|${actionId}|${inputKey}|${hostId}`
    : `${userId}|${actionId}|${hostId}`;
}

/** After a change, the next read of this host goes back to the host. */
export function dropResourceCache(hostId: number): void {
  const suffix = `|${hostId}`;
  for (const key of cache.keys()) {
    if (key.endsWith(suffix)) cache.delete(key);
  }
}

export function remember(key: string, entry: CacheEntry): void {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.delete(key);
  cache.set(key, entry);
}

export const SERVER = "server";

/** After a change to a server wide resource, its signals read again. */
export function dropServerSignals(): void {
  for (const key of cache.keys()) {
    if (key.endsWith(`|${SERVER}`)) cache.delete(key);
  }
}
