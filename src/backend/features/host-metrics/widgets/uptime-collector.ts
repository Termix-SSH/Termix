import { formatUptime } from "../util.js";

interface Uptime {
  seconds: number | null;
  formatted: string | null;
}

/** Uptime from /proc/uptime. */
export function readUptime(text = ""): Uptime {
  const seconds = text ? Number(text.split(/\s+/)[0]) : NaN;
  return Number.isFinite(seconds)
    ? { seconds, formatted: formatUptime(seconds) }
    : { seconds: null, formatted: null };
}
