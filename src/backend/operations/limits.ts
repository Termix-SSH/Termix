/**
 * Caps on how much runs at once. The SSH pool caps per key, not per host, so a
 * large rollout or an all hosts table needs its own limit here.
 */

import { ConcurrentLimiter } from "../utils/limiter.js";

export const MAX_RUNNING = 32;
const MAX_PER_HOST = 3;

const everything = new ConcurrentLimiter(MAX_RUNNING);
const perHost = new Map<number, ConcurrentLimiter>();
const exclusive = new Map<number, ConcurrentLimiter>();

function slotsFor(
  map: Map<number, ConcurrentLimiter>,
  hostId: number,
  size: number,
): ConcurrentLimiter {
  let slots = map.get(hostId);
  if (!slots) {
    slots = new ConcurrentLimiter(size);
    map.set(hostId, slots);
  }
  return slots;
}

/** Runs `work` once there is room. Exclusive work on a host goes one at a time. */
export async function withLimits<T>(
  options: { hostId?: number; exclusive?: boolean },
  work: () => Promise<T>,
): Promise<T> {
  const { hostId } = options;
  const release: Array<() => void> = [];
  const hold = async (
    slots: ConcurrentLimiter,
    map?: Map<number, ConcurrentLimiter>,
  ) => {
    const give = await slots.acquire();
    release.unshift(() => {
      give();
      if (map && hostId !== undefined && slots.activeCount === 0) {
        map.delete(hostId);
      }
    });
  };

  try {
    // Same order everywhere, so two runs cannot wait on each other.
    if (hostId !== undefined && options.exclusive) {
      await hold(slotsFor(exclusive, hostId, 1), exclusive);
    }
    if (hostId !== undefined) {
      await hold(slotsFor(perHost, hostId, MAX_PER_HOST), perHost);
    }
    await hold(everything);
    return await work();
  } finally {
    for (const give of release) give();
  }
}

/** Shares one in-flight promise per key, so one read serves every waiter. */
const inflight = new Map<string, Promise<unknown>>();

export function coalesce<T>(key: string, work: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const started = work().finally(() => inflight.delete(key));
  inflight.set(key, started);
  return started;
}
