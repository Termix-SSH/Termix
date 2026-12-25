import i18n from "i18next";
import { isolateLtr } from "@/i18n/direction";
import { parseServerTime } from "./server-time";
import {
  formatWith,
  intlLocale,
  parseDateFormat,
  type DateFormatPrefs,
  type DateStyle,
  type TimeStyle,
} from "@/types/date-format";

/**
 * 1536 reads as "1.5 KB". Below 10 it shows one decimal and above it none,
 * unless `digits` asks for a fixed number. `iec` writes KiB for KB.
 */
export function formatBytes(
  bytes: number,
  options?: { digits?: number; iec?: boolean },
): string {
  return isolateLtr(bytesText(bytes, options));
}

function bytesText(
  bytes: number,
  { digits, iec = false }: { digits?: number; iec?: boolean } = {},
): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const places = (value: number, unit: number) =>
    unit === 0 ? 0 : (digits ?? (Number(value.toFixed(1)) < 10 ? 1 : 0));
  let value = bytes;
  let unit = 0;
  // Goes by the number as written, so 1048575 reads "1.0 MB" and not "1024 KB".
  while (Number(value.toFixed(places(value, unit))) >= 1024 && unit < 4) {
    value /= 1024;
    unit++;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  return `${value.toFixed(places(value, unit))} ${"BKMGT"[unit]}${iec ? "iB" : "B"}`;
}

export function formatRate(bytesPerSecond: number): string {
  return isolateLtr(`${bytesText(bytesPerSecond, { digits: 1 })}/s`);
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

const STORAGE_KEY = "termix-date-format";

let cached: { saved: string | null; prefs: DateFormatPrefs } | null = null;

export function dateFormatPrefs(): DateFormatPrefs {
  const saved =
    typeof localStorage === "undefined"
      ? null
      : localStorage.getItem(STORAGE_KEY);
  if (!cached || cached.saved !== saved)
    cached = { saved, prefs: parseDateFormat(saved) };
  return cached.prefs;
}

/** Saves the pick and repaints every screen that shows text. */
export function setDateFormatPrefs(prefs: DateFormatPrefs | null): void {
  const next = prefs ? JSON.stringify(prefs) : null;
  if (next === localStorage.getItem(STORAGE_KEY)) return;
  if (next === null) localStorage.removeItem(STORAGE_KEY);
  else localStorage.setItem(STORAGE_KEY, next);
  i18n.emit("languageChanged", i18n.language);
}

/** The Intl locale of the language picked in Termix. */
function currentLocale(): string {
  return intlLocale(i18n.language);
}

export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** The zone times are shown in. */
export function timeZone(): string {
  return dateFormatPrefs().zone || deviceTimeZone();
}

/** A date, a server timestamp or epoch milliseconds. */
export type TimeValue = Date | string | number;

function toDate(value: TimeValue): Date {
  if (value instanceof Date) return value;
  return typeof value === "string" ? parseServerTime(value) : new Date(value);
}

function write(
  value: TimeValue | null | undefined,
  date: DateStyle | null,
  time: TimeStyle | null,
  zone?: string,
  hour?: "12" | "24",
): string {
  if (value === null || value === undefined || value === "") return "";
  const prefs = dateFormatPrefs();
  return formatWith(
    {
      locale: currentLocale(),
      prefs: {
        ...prefs,
        ...(zone ? { zone } : {}),
        ...(hour ? { hour } : {}),
      },
    },
    toDate(value),
    date,
    time,
  );
}

export function formatDateTime(
  value: TimeValue | null | undefined,
  { zone, ...style }: DateStyle & TimeStyle & { timeZone?: string } = {},
): string {
  const { timeZone: inZone, ...rest } = style;
  return write(value, rest, { seconds: rest.seconds, zone }, inZone);
}

export function formatDate(
  value: TimeValue | null | undefined,
  style: DateStyle & { timeZone?: string } = {},
): string {
  const { timeZone: inZone, ...rest } = style;
  return write(value, rest, null, inZone);
}

export function formatTime(
  value: TimeValue | null | undefined,
  style: TimeStyle & { timeZone?: string; hour?: "12" | "24" } = {},
): string {
  const { timeZone: inZone, hour, ...rest } = style;
  return write(value, null, rest, inZone, hour);
}

/** A wall clock time such as a schedule's, with no date or zone. */
export function formatClock(hour: number, minute: number): string {
  return formatTime(Date.UTC(2000, 0, 1, hour, minute), { timeZone: "UTC" });
}

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(currentLocale(), options).format(value);
}

/** "5 minutes ago" in the user's language, or "5m ago" when `narrow`. */
export function timeAgo(
  time: string | Date,
  language: string,
  style: "long" | "narrow" = "long",
): string {
  const ms = toDate(time).getTime();
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.round((ms - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat(intlLocale(language), {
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
  return Number.isNaN(date.getTime()) ? value : formatDate(date);
}
