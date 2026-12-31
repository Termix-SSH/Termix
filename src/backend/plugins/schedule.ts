/**
 * ctx.schedule: timers a plugin owns. They live in the plugin's disposable
 * bag, so deactivate clears every one of them.
 */

import type { PluginSchedule } from "@termix-ssh/plugin-sdk/backend";
import { createTimers } from "../schedule/timers.js";
import type { DisposableBag } from "./disposables.js";

export function createPluginSchedule(
  bag: DisposableBag,
  logError: (message: string, error: unknown) => void,
): PluginSchedule {
  const timers = createTimers(bag, (error) =>
    logError("Scheduled job failed", error),
  );
  return {
    every: (intervalMs, fn, options) =>
      timers.every(intervalMs, fn, {
        runNow: options?.runNow,
        jitterMs: options?.jitterMs,
      }),
    after: timers.after,
    // Only the plugin process supervisor acts on this; in process it is a no-op.
    keepAwake: () => {},
  };
}
