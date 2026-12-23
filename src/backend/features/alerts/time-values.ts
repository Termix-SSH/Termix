/** Checks the time windows and summary settings people send. */

import type {
  SummarySettings,
  WeeklyWindow,
} from "../../../types/alerts/types.js";

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isClock(value: unknown): value is string {
  return typeof value === "string" && CLOCK.test(value);
}

export function isZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isDay(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 6;
}

export function readWindow(value: unknown): WeeklyWindow | null {
  const input = (value ?? {}) as Record<string, unknown>;
  const days = Array.isArray(input.days)
    ? [...new Set(input.days.filter(isDay))].sort()
    : [];
  if (!days.length || !isClock(input.from) || !isClock(input.to)) return null;
  if (!isZone(input.zone)) return null;
  return { days, from: input.from, to: input.to, zone: input.zone };
}

export function readSummary(value: unknown): SummarySettings | null {
  const input = (value ?? {}) as Record<string, unknown>;
  if (input.every !== "daily" && input.every !== "weekly") return null;
  if (!isClock(input.time) || !isZone(input.zone)) return null;
  return {
    every: input.every,
    day: isDay(input.day) ? input.day : 1,
    time: input.time,
    zone: input.zone,
    urgent: input.urgent !== false,
    sendEmpty: input.sendEmpty === true,
  };
}
