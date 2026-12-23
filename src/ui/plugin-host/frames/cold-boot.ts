/**
 * How many plugins are booting cold: their frame starts only to learn what
 * they register, since nothing was cached. The first-run screen reads this.
 */

import { createListeners } from "@/lib/listeners";

interface ColdBoot {
  total: number;
  done: number;
}

let snapshot: ColdBoot = { total: 0, done: 0 };
const listeners = createListeners();

function set(next: ColdBoot): void {
  snapshot = next;
  listeners.emit();
}

/** Counts a cold boot until its promise settles either way. */
export function trackColdBoot(boot: Promise<unknown>): void {
  set({ ...snapshot, total: snapshot.total + 1 });
  const settle = () => set({ ...snapshot, done: snapshot.done + 1 });
  boot.then(settle, settle);
}

export function getColdBoot(): ColdBoot {
  return snapshot;
}

export const subscribeColdBoot = listeners.subscribe;

/** Test seam. */
export function resetColdBoot(): void {
  snapshot = { total: 0, done: 0 };
  listeners.clear();
}
