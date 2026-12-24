/**
 * Repeating work in this process: runs that never overlap, errors that are
 * logged, and everything stopped with its owner. Work that has to run at a
 * set time, also after a restart, is a saved schedule instead.
 */

import { systemLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";

interface EveryOptions {
  /** Names the job in the log. */
  id?: string;
  runNow?: boolean;
  /** Waits this long for the first run, then repeats from there. */
  firstAfterMs?: number;
  /** Spreads the start over up to this long, and runs once there. */
  jitterMs?: number;
}

type Job = () => unknown;

export interface Timers {
  every(intervalMs: number, job: Job, options?: EveryOptions): () => void;
  after(delayMs: number, job: Job): () => void;
}

/** Where the stops are kept, so the owner's end stops the timers too. */
interface StopList {
  add(stop: () => void, label: string): () => void;
}

export function createTimers(
  stops: StopList,
  logError: (error: unknown, id?: string) => void,
): Timers {
  const run = async (job: Job, id?: string) => {
    try {
      await job();
    } catch (error) {
      logError(error, id);
    }
  };

  return {
    every(intervalMs, job, options = {}) {
      let running = false;
      let stopped = false;
      let interval: NodeJS.Timeout | undefined;
      let first: NodeJS.Timeout | undefined;

      const tick = () => {
        if (running || stopped) return;
        running = true;
        void run(job, options.id).finally(() => {
          running = false;
        });
      };
      const repeat = () => {
        interval = setInterval(tick, Math.max(1, intervalMs));
        interval.unref?.();
      };

      const spread = Math.max(0, options.jitterMs ?? 0);
      const wait = (options.firstAfterMs ?? 0) + Math.random() * spread;
      if (wait > 0) {
        first = setTimeout(() => {
          repeat();
          tick();
        }, wait);
        first.unref?.();
      } else {
        repeat();
      }
      if (options.runNow) tick();

      let drop = () => {};
      const stop = () => {
        if (stopped) return;
        stopped = true;
        clearTimeout(first);
        clearInterval(interval);
        drop();
      };
      drop = stops.add(stop, "scheduled job");
      return stop;
    },

    after(delayMs, job) {
      let done = false;
      let drop = () => {};
      const timer = setTimeout(
        () => {
          done = true;
          drop();
          void run(job);
        },
        Math.max(0, delayMs),
      );
      timer.unref?.();
      const cancel = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        drop();
      };
      drop = stops.add(cancel, "scheduled job");
      return cancel;
    },
  };
}

const coreStops = new Set<() => void>();

/** Timers of core itself. A feature uses ctx.schedule. */
export const coreTimers: Timers = createTimers(
  {
    add(stop) {
      coreStops.add(stop);
      return () => coreStops.delete(stop);
    },
  },
  (error, id = "job") =>
    systemLogger.warn(`Scheduled ${id.replaceAll("_", " ")} failed`, {
      operation: id,
      error: getErrorMessage(error),
    }),
);

export function stopCoreTimers(): void {
  for (const stop of [...coreStops]) stop();
}
