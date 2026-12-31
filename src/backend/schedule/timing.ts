/** When a saved schedule runs next, in the time zone it was made in. */

import { Cron } from "croner";

export type Timing =
  /** Every so many minutes. */
  | { every: number }
  /**
   * A cron line of five fields in an IANA time zone. A time the clock skips
   * runs right after the gap, and one that comes twice runs once.
   */
  | { cron: string; zone: string }
  /** Once, at this moment (ISO). */
  | { at: string };

export interface TimeOfDay {
  hour: number;
  minute?: number;
  zone: string;
}

export function daily({ hour, minute = 0, zone }: TimeOfDay): Timing {
  return { cron: `${minute} ${hour} * * *`, zone };
}

/** `days` are 0 (Sunday) to 6. */
export function weekly(
  days: readonly number[],
  { hour, minute = 0, zone }: TimeOfDay,
): Timing {
  return { cron: `${minute} ${hour} * * ${days.join(",")}`, zone };
}

export class TimingError extends Error {}

function parse(timing: { cron: string; zone: string }): Cron {
  try {
    // Checked first: the pattern alone parses with a zone that does not exist.
    new Intl.DateTimeFormat("en-US", { timeZone: timing.zone });
  } catch {
    throw new TimingError("The time zone is not known");
  }
  try {
    return new Cron(timing.cron, {
      timezone: timing.zone,
      mode: "5-part",
      fixedTimeRule: "no-wildcard",
      paused: true,
    });
  } catch {
    throw new TimingError("The schedule is not a valid cron line");
  }
}

/** The first run after `after`, or null when there is none. */
export function nextRun(timing: Timing, after: Date): Date | null {
  if ("at" in timing) {
    const at = new Date(timing.at);
    if (Number.isNaN(at.getTime())) throw new TimingError("Not a valid time");
    return at > after ? at : null;
  }
  if ("every" in timing) {
    if (!Number.isFinite(timing.every) || timing.every < 1) {
      throw new TimingError("The interval must be a minute or more");
    }
    return new Date(after.getTime() + timing.every * 60_000);
  }
  return parse(timing).nextRun(after);
}

/** Throws a TimingError with a reason for a schedule that never runs. */
export function checkTiming(timing: Timing, now = new Date()): void {
  const next = nextRun(timing, now);
  if (!("at" in timing) && !next) {
    throw new TimingError("The schedule never runs");
  }
}
