import type { FeatureContext } from "../types.js";

/** Logins waiting at once. Far more than people start in ten minutes. */
export const MAX_PENDING = 1000;
const SWEEP_EVERY_MS = 60 * 1000;

interface Waiting {
  createdAt?: number;
  expiresAt?: number;
}

/**
 * Room for one more entry under a prefix. Anyone can start a login, so old
 * entries go, and past the limit the ones closest to their end go too.
 */
export function createPendingStore(
  ctx: FeatureContext,
  prefix: string,
  ttlMs: number,
) {
  let sweptAt = 0;

  async function makeRoom(): Promise<void> {
    const now = Date.now();
    const keys = (await ctx.kv.list()).filter((key) => key.startsWith(prefix));
    if (keys.length < MAX_PENDING && now - sweptAt < SWEEP_EVERY_MS) return;
    sweptAt = now;
    const kept: { key: string; ends: number }[] = [];
    for (const key of keys) {
      const entry = (await ctx.kv.get(key)) as Waiting | null;
      const ends = entry?.expiresAt ?? (entry?.createdAt ?? 0) + ttlMs;
      if (ends <= now) await ctx.kv.delete(key);
      else kept.push({ key, ends });
    }
    if (kept.length < MAX_PENDING) return;
    kept.sort((a, b) => a.ends - b.ends);
    // A tenth goes at once, so a busy minute does not sort on every login.
    const drop = kept.length - Math.floor(MAX_PENDING * 0.9);
    for (const { key } of kept.slice(0, drop)) await ctx.kv.delete(key);
  }

  return {
    async add(id: string, value: unknown): Promise<void> {
      await makeRoom();
      await ctx.kv.set(`${prefix}${id}`, value);
    },
  };
}
