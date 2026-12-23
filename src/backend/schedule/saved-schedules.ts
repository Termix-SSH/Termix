/**
 * The one scheduler for work at a set time. A schedule is a row in the
 * database, so it survives a restart, and one timer looks for the ones that
 * are due. The feature keeps what to do in its own table and gets the item's
 * id back when its time has come.
 */

import { createCurrentSavedScheduleRepository } from "../database/repositories/factory.js";
import type { SavedScheduleRecord } from "../database/repositories/saved-schedule-repository.js";
import { systemLogger } from "../logging/logger.js";
import { runWithoutActor } from "../plugins/actor.js";
import { getErrorMessage } from "../utils/error-message.js";
import { withDeadline } from "../utils/shutdown.js";
import { createTimers } from "./timers.js";
import { checkTiming, nextRun, type Timing } from "./timing.js";

const TICK_MS = 15_000;
/** Later than this means the server was off or asleep at the time. */
const LATE_MS = 2 * 60_000;
const DEFAULT_JITTER_MS = 20_000;
const STOP_WAIT_MS = 3000;

export interface ScheduledRun {
  item: string;
  /** The time it was meant to run at. */
  dueAt: Date;
  /** Aborted when the feature or the server stops. */
  signal: AbortSignal;
}

export interface SavedScheduleOptions {
  run: (due: ScheduledRun) => Promise<unknown> | unknown;
  /** What happens to a run the server slept through: once now, or not at all. */
  missed: "run" | "skip";
  /** Each run waits a random time up to this. 20 seconds by default. */
  jitterMs?: number;
}

export interface SavedScheduleState {
  timing: Timing;
  nextRunAt: string;
  lastRunAt: string | null;
}

export interface SavedSchedule {
  /**
   * Adds or changes the item's schedule and returns its next run. The same
   * timing again changes nothing, so it is safe to call at every start. An
   * `at` that is past runs right away.
   * Throws a TimingError with a reason for the user.
   */
  set(item: string, timing: Timing): Promise<string>;
  get(item: string): Promise<SavedScheduleState | null>;
  remove(item: string): Promise<void>;
}

type Repository = ReturnType<typeof createCurrentSavedScheduleRepository>;

export function createSavedSchedules(
  repository: () => Repository = () => createCurrentSavedScheduleRepository(),
) {
  interface Kind extends SavedScheduleOptions {
    abort: AbortController;
    /** Due rows by id, in their random wait. */
    waiting: Map<number, NodeJS.Timeout>;
    running: Map<string, Promise<void>>;
  }
  const kinds = new Map<string, Kind>();
  let stopTicking: (() => void) | null = null;

  const warn = (message: string, kind: string, error: unknown) =>
    systemLogger.warn(message, {
      operation: "saved_schedule",
      kind,
      error: getErrorMessage(error),
    });

  /** Runs that are missed do not pile up: the next one is always ahead. */
  function following(row: SavedScheduleRecord, now: Date): string | null {
    const timing = JSON.parse(row.timing) as Timing;
    if ("at" in timing) return null;
    const due = new Date(row.nextRunAt);
    if (!("every" in timing))
      return nextRun(timing, now)?.toISOString() ?? null;
    const step = timing.every * 60_000;
    const steps = Math.floor((now.getTime() - due.getTime()) / step) + 1;
    return new Date(due.getTime() + steps * step).toISOString();
  }

  async function start(row: SavedScheduleRecord, kind: Kind, late: boolean) {
    const now = new Date();
    // Moved on before it runs, so a run that takes the server down does not
    // do it again at every start.
    const skip = (late && kind.missed === "skip") || kind.running.has(row.item);
    const moved = await repository().advance(
      row,
      following(row, now),
      skip ? row.lastRunAt : now.toISOString(),
    );
    if (!moved || skip || kind.abort.signal.aborted) return;
    const work = Promise.resolve()
      .then(() =>
        kind.run({
          item: row.item,
          dueAt: new Date(row.nextRunAt),
          signal: kind.abort.signal,
        }),
      )
      .then(
        () => undefined,
        (error) => warn("A scheduled run failed", row.kind, error),
      )
      .finally(() => kind.running.delete(row.item));
    kind.running.set(row.item, work);
  }

  async function tick(): Promise<void> {
    const now = Date.now();
    const due = await repository().listDue(
      [...kinds.keys()],
      new Date(now).toISOString(),
    );
    for (const row of due) {
      const kind = kinds.get(row.kind);
      if (!kind || kind.waiting.has(row.id)) continue;
      const late = now - Date.parse(row.nextRunAt) > LATE_MS;
      const timer = setTimeout(
        () => {
          kind.waiting.delete(row.id);
          start(row, kind, late).catch((error) =>
            warn("A schedule could not run", row.kind, error),
          );
        },
        Math.random() * (kind.jitterMs ?? DEFAULT_JITTER_MS),
      );
      timer.unref?.();
      kind.waiting.set(row.id, timer);
    }
  }

  const timers = createTimers({ add: () => () => {} }, (error) =>
    warn("The schedules could not be read", "all", error),
  );

  /** `kind` never changes once released: the rows are saved under it. */
  function register(
    name: string,
    options: SavedScheduleOptions,
  ): { schedule: SavedSchedule; stop: () => Promise<void> } {
    if (kinds.has(name)) throw new Error(`Schedule ${name} is taken`);
    const kind: Kind = {
      ...options,
      abort: new AbortController(),
      waiting: new Map(),
      running: new Map(),
    };
    kinds.set(name, kind);
    // Without the actor of a request that happens to start it.
    stopTicking ??= runWithoutActor(() =>
      timers.every(TICK_MS, tick, { runNow: true }),
    );

    return {
      schedule: {
        async set(item, timing) {
          checkTiming(timing);
          const saved = JSON.stringify(timing);
          const row = await repository().find(name, item);
          if (row?.timing === saved) return row.nextRunAt;
          const next =
            "at" in timing
              ? new Date(timing.at).toISOString()
              : nextRun(timing, new Date())!.toISOString();
          await repository().save(name, item, saved, next);
          return next;
        },
        async get(item) {
          const row = await repository().find(name, item);
          return (
            row && {
              timing: JSON.parse(row.timing) as Timing,
              nextRunAt: row.nextRunAt,
              lastRunAt: row.lastRunAt,
            }
          );
        },
        remove: (item) => repository().delete(name, item),
      },
      async stop() {
        if (kinds.get(name) !== kind) return;
        kinds.delete(name);
        if (kinds.size === 0) {
          stopTicking?.();
          stopTicking = null;
        }
        for (const timer of kind.waiting.values()) clearTimeout(timer);
        kind.abort.abort();
        await withDeadline(
          Promise.all(kind.running.values()),
          kind.running.size ? STOP_WAIT_MS : 0,
        );
      },
    };
  }

  return { register, tick };
}

export const savedSchedules = createSavedSchedules();
