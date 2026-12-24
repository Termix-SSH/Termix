/**
 * RFC 4180 field escaping.
 *
 * A field starting with =, +, - or @ is a formula to spreadsheet software,
 * so a value somebody else chose could run on open. A leading single quote
 * stops that and keeps the value readable.
 */
export function escapeCsvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  // Spaces in front do not stop some of them from reading a formula.
  if (/^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** One CSV line. Numbers go in as they are, so they stay numbers. */
export function csvLine(values: unknown[]): string {
  return `${values
    .map((value) =>
      typeof value === "number" ? String(value) : escapeCsvField(value),
    )
    .join(",")}\r\n`;
}

/**
 * "2026-10-25T02:30:00+01:00" in the given IANA zone, UTC when it is not a
 * zone we know.
 */
export function isoWithOffset(at: number, zone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = zoneFormat(zone).formatToParts(at);
  } catch {
    parts = zoneFormat("UTC").formatToParts(at);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const offset = get("timeZoneName").replace("GMT", "") || "+00:00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}${offset}`;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function zoneFormat(zone: string): Intl.DateTimeFormat {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    });
    formats.set(zone, format);
  }
  return format;
}

/** A file name part with nothing a header or a path would read. */
export function fileNamePart(name: string): string {
  return (
    name
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^[-.]+|(?<![-.])[-.]+$/g, "")
      .slice(0, 60) || "host"
  );
}
