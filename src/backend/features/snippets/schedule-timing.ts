/** A schedule's repeat choice as the core scheduler's timing, and its limits. */

import {
  checkTiming,
  daily,
  nextRun,
  TimingError,
  weekly,
  type Timing,
} from "../../schedule/timing.js";
import {
  DEFAULT_TIME_LIMIT_MINUTES,
  MAX_TIME_LIMIT_MINUTES,
  MIN_SCHEDULE_MINUTES,
  type ScheduleInput,
  type ScheduleRepeat,
  type ScheduleTarget,
} from "../../../types/snippets/schedules.js";
import { isRecord } from "../../utils/values.js";
import { MAX_RUN_HOSTS } from "./runs.js";

const MAX_EVERY_MINUTES = 7 * 24 * 60;
/** How many upcoming runs of a cron line are checked for the closest two. */
const CHECKED_RUNS = 500;

export function scheduleTiming(repeat: ScheduleRepeat, zone: string): Timing {
  switch (repeat.kind) {
    case "every":
      return { every: repeat.minutes };
    case "hourly":
      return { cron: `${repeat.minute} * * * *`, zone };
    case "daily":
      return daily({ hour: repeat.hour, minute: repeat.minute, zone });
    case "weekly":
      return weekly(repeat.days, {
        hour: repeat.hour,
        minute: repeat.minute,
        zone,
      });
    case "cron":
      return { cron: repeat.line, zone };
  }
}

/** Throws a TimingError for a schedule that never runs or runs too often. */
export function checkRepeat(
  repeat: ScheduleRepeat,
  zone: string,
  now = new Date(),
): void {
  const tooOften = `Runs must be at least ${MIN_SCHEDULE_MINUTES} minutes apart`;
  if (repeat.kind === "every") {
    if (repeat.minutes < MIN_SCHEDULE_MINUTES) throw new TimingError(tooOften);
    return;
  }
  const timing = scheduleTiming(repeat, zone);
  checkTiming(timing, now);
  if (repeat.kind !== "cron") return;
  let last = nextRun(timing, now);
  for (let i = 0; last && i < CHECKED_RUNS; i++) {
    const next = nextRun(timing, last);
    if (!next) return;
    if (next.getTime() - last.getTime() < MIN_SCHEDULE_MINUTES * 60_000) {
      throw new TimingError(tooOften);
    }
    last = next;
  }
}

function whole(value: unknown, min: number, max: number): value is number {
  return (
    Number.isInteger(value) && Number(value) >= min && Number(value) <= max
  );
}

function parseRepeat(raw: unknown): ScheduleRepeat | null {
  if (!isRecord(raw)) return null;
  const { kind, minutes, hour, minute, days, line } = raw;
  if (kind === "every") {
    return whole(minutes, 1, MAX_EVERY_MINUTES) ? { kind, minutes } : null;
  }
  if (kind === "hourly") {
    return whole(minute, 0, 59) ? { kind, minute } : null;
  }
  if (kind === "cron") {
    return typeof line === "string" && line.trim() && line.length <= 100
      ? { kind, line: line.trim() }
      : null;
  }
  if (!whole(hour, 0, 23) || !whole(minute, 0, 59)) return null;
  if (kind === "daily") return { kind, hour, minute };
  if (kind !== "weekly" || !Array.isArray(days)) return null;
  const unique = [...new Set(days)];
  return unique.length > 0 && unique.every((day) => whole(day, 0, 6))
    ? { kind, days: (unique as number[]).sort(), hour, minute }
    : null;
}

function parseTarget(raw: unknown): ScheduleTarget | null {
  if (!isRecord(raw)) return null;
  const { type, hostIds, folder, tag } = raw;
  if (type === "hosts" && Array.isArray(hostIds)) {
    const ids = [...new Set(hostIds)];
    return ids.length > 0 &&
      ids.length <= MAX_RUN_HOSTS &&
      ids.every((id) => whole(id, 1, Number.MAX_SAFE_INTEGER))
      ? { type, hostIds: ids as number[] }
      : null;
  }
  const name = type === "folder" ? folder : type === "tag" ? tag : null;
  if (typeof name !== "string" || !name.trim() || name.length > 255)
    return null;
  return type === "folder"
    ? { type, folder: name.trim() }
    : { type: "tag", tag: name.trim() };
}

/** A request body, or the reason it can't be a schedule. */
export function parseSchedule(
  body: unknown,
): { input: ScheduleInput } | { error: string } {
  if (!isRecord(body)) return { error: "Invalid schedule" };
  const snippetId = Number(body.snippetId);
  if (!whole(snippetId, 1, Number.MAX_SAFE_INTEGER)) {
    return { error: "Snippet ID is required" };
  }
  const target = parseTarget(body.target);
  if (!target) {
    return { error: `Pick 1 to ${MAX_RUN_HOSTS} hosts, a folder or a tag` };
  }
  const repeat = parseRepeat(body.repeat);
  if (!repeat) return { error: "Pick when it runs" };
  const zone = typeof body.zone === "string" ? body.zone.slice(0, 64) : "";
  if (!zone) return { error: "The time zone is required" };
  const timeLimitMinutes = body.timeLimitMinutes ?? DEFAULT_TIME_LIMIT_MINUTES;
  if (!whole(timeLimitMinutes, 1, MAX_TIME_LIMIT_MINUTES)) {
    return {
      error: `The time limit is 1 to ${MAX_TIME_LIMIT_MINUTES} minutes`,
    };
  }
  try {
    checkRepeat(repeat, zone);
  } catch (error) {
    if (error instanceof TimingError) return { error: error.message };
    throw error;
  }
  const inputValues = Object.fromEntries(
    Object.entries(isRecord(body.inputValues) ? body.inputValues : {}).filter(
      (entry): entry is [string, string] =>
        /^INPUT_\d+$/.test(entry[0]) && typeof entry[1] === "string",
    ),
  );
  return {
    input: {
      snippetId,
      target,
      repeat,
      zone,
      inputValues,
      timeLimitMinutes,
      enabled: body.enabled !== false,
    },
  };
}
