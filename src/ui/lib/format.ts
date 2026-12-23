import { parseServerTime } from "./server-time";

/**
 * 1536 reads as "1.5 KB". Below 10 it shows one decimal and above it none,
 * unless `digits` asks for a fixed number. `iec` writes KiB for KB.
 */
export function formatBytes(
  bytes: number,
  { digits, iec = false }: { digits?: number; iec?: boolean } = {},
): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < 4) {
    value /= 1024;
    unit++;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  return `${value.toFixed(digits ?? (value < 10 ? 1 : 0))} ${"BKMGT"[unit]}${iec ? "iB" : "B"}`;
}

export function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond, { digits: 1 })}/s`;
}

export function splitDuration(totalSeconds: number) {
  const total = Math.max(0, Math.floor(totalSeconds));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

/** "5 minutes ago" in the user's language, or "5m ago" when `narrow`. */
export function timeAgo(
  time: string | Date,
  language: string,
  style: "long" | "narrow" = "long",
): string {
  const ms = (
    typeof time === "string" ? parseServerTime(time) : time
  ).getTime();
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.round((ms - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat(language || "en", {
    numeric: "auto",
    style,
  });
  const abs = Math.abs(seconds);
  if (abs < 60) return format.format(seconds, "second");
  if (abs < 3600) return format.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return format.format(Math.round(seconds / 3600), "hour");
  return format.format(Math.round(seconds / 86400), "day");
}

/** The day in the user's own format, or the text as it is when not a date. */
export function shortDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}
