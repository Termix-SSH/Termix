/**
 * How a person wants dates, times and numbers written. One formatter for the
 * web UI and for text the server sends them.
 */
export interface DateFormatPrefs {
  hour: "auto" | "12" | "24";
  order: "auto" | "dmy" | "mdy" | "ymd";
  /** An IANA name, or "" to use the device's own. */
  zone: string;
  /** The zone of the device they last used, for the server. */
  seenZone?: string;
}

export const AUTO_DATE_FORMAT: DateFormatPrefs = {
  hour: "auto",
  order: "auto",
  zone: "",
};

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Reads a saved value; anything unknown falls back to Automatic. */
export function parseDateFormat(saved: unknown): DateFormatPrefs {
  let value: Record<string, unknown> = {};
  try {
    const parsed: unknown =
      typeof saved === "string" ? JSON.parse(saved) : saved;
    if (parsed && typeof parsed === "object")
      value = parsed as Record<string, unknown>;
  } catch {
    // Automatic.
  }
  const hour = value.hour === "12" || value.hour === "24" ? value.hour : "auto";
  const order =
    value.order === "dmy" || value.order === "mdy" || value.order === "ymd"
      ? value.order
      : "auto";
  return {
    hour,
    order,
    zone: isTimeZone(value.zone) ? value.zone : "",
    ...(isTimeZone(value.seenZone) ? { seenZone: value.seenZone } : {}),
  };
}

/** A Termix language code as an Intl locale. */
export function intlLocale(language: string | null | undefined): string {
  const code = (language || "en").replaceAll("_", "-");
  const locale = code === "no" ? "nb" : code;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(locale).length
      ? locale
      : "en";
  } catch {
    return "en";
  }
}

export interface DateStyle {
  /** null leaves the month out. */
  month?: "numeric" | "short" | "long" | null;
  weekday?: "short" | "long";
  day?: boolean;
  year?: boolean;
}

export interface TimeStyle {
  seconds?: boolean;
  /** Adds the zone's short name. */
  zone?: boolean;
}

export interface FormatContext {
  locale: string;
  prefs: DateFormatPrefs;
  /** Used when neither the prefs nor the caller name a zone. */
  zone?: string;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function format(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(options);
  let cached = formats.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat(locale, options);
    formats.set(key, cached);
  }
  return cached;
}

function zoneOf(context: FormatContext): string | undefined {
  return context.prefs.zone || context.zone || undefined;
}

/** `time: null` writes the date alone, `date: null` the time alone. */
export function formatWith(
  context: FormatContext,
  at: Date,
  date: DateStyle | null,
  time: TimeStyle | null,
): string {
  if (!Number.isFinite(at.getTime())) return "";
  const parts: string[] = [];
  if (date) parts.push(datePart(context, at, date));
  if (time) parts.push(timePart(context, at, time));
  return parts.join(date && time ? ", " : "");
}

function datePart(
  context: FormatContext,
  at: Date,
  { month = "numeric", weekday, day = true, year = true }: DateStyle,
): string {
  const { locale, prefs } = context;
  const options: Intl.DateTimeFormatOptions = {
    timeZone: zoneOf(context),
    ...(month ? { month } : {}),
    ...(day ? { day: "numeric" } : {}),
    ...(year ? { year: "numeric" } : {}),
    ...(weekday ? { weekday } : {}),
  };
  if (prefs.order === "auto") return format(locale, options).format(at);

  const found = Object.fromEntries(
    format(locale, options)
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const numeric = month === "numeric";
  const two = (value?: string) => value?.padStart(2, "0");
  const d = numeric ? two(found.day) : found.day;
  const m = numeric ? two(found.month) : found.month;
  const y = found.year;
  const order =
    prefs.order === "dmy"
      ? [d, m, y]
      : prefs.order === "mdy"
        ? [m, d, y]
        : [y, m, d];
  const text = order
    .filter(Boolean)
    .join(numeric ? (prefs.order === "ymd" ? "-" : "/") : " ");
  return [found.weekday, text].filter(Boolean).join(" ");
}

function timePart(
  context: FormatContext,
  at: Date,
  { seconds = false, zone = false }: TimeStyle,
): string {
  const { locale, prefs } = context;
  return format(locale, {
    timeZone: zoneOf(context),
    hour: "numeric",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    ...(zone ? { timeZoneName: "short" } : {}),
    ...(prefs.hour === "auto"
      ? {}
      : { hourCycle: prefs.hour === "12" ? "h12" : "h23" }),
  }).format(at);
}
