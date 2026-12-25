/** Weekly time windows in a person's zone, like "Sundays 2 to 4 AM". */

import { daily, nextRun, weekly } from "../../schedule/timing.js";
import type { WeeklyWindow } from "../../../types/alerts/types.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function clock(value: string): { hour: number; minute: number } {
  const [hour, minute] = value.split(":").map(Number);
  return { hour, minute };
}

/**
 * Each time the window is open that overlaps [from, to), in epoch ms. The end
 * is the next wall clock `to` after the start, so daylight saving moves with
 * the zone. A `to` at or before `from` ends the following day.
 */
export function windowOccurrences(
  window: WeeklyWindow,
  from: number,
  to: number,
): { from: number; to: number }[] {
  if (!window.days.length) return [];
  const starts = weekly(window.days, {
    ...clock(window.from),
    zone: window.zone,
  });
  const ends = daily({ ...clock(window.to), zone: window.zone });
  const found: { from: number; to: number }[] = [];
  // No window is longer than a day plus the hour a clock change adds.
  let start = nextRun(starts, new Date(from - DAY - 2 * 60 * MINUTE));
  while (start && start.getTime() < to) {
    const end = nextRun(ends, start)?.getTime() ?? start.getTime() + DAY;
    if (end > from) found.push({ from: start.getTime(), to: end });
    start = nextRun(starts, start);
  }
  return found;
}

export function inWindow(window: WeeklyWindow, now: number): boolean {
  return windowOccurrences(window, now, now + 1).length > 0;
}
