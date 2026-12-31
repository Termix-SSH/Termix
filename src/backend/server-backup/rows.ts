/**
 * Table rows as text: one JSON array per line. JSON has no bytes and loses
 * precision on big whole numbers, so those two are written as small objects.
 */

import { damaged } from "./problem.js";

export type RowValue = null | string | number | bigint | boolean | Buffer;

/** What a column holds, the same names on every database type. */
export type ColumnKind =
  "text" | "integer" | "real" | "boolean" | "bytes" | "time" | "json";

/** V8 cannot make a string longer than this, so no row may be either. */
const MAX_LINE_BYTES = 256 * 1024 * 1024;
const FLUSH_BYTES = 256 * 1024;

export function columnKind(type: string): ColumnKind {
  const name = type.toLowerCase();
  if (/^(boolean|bool)\b|^tinyint\(1\)/.test(name)) return "boolean";
  if (/blob|bytea|binary/.test(name)) return "bytes";
  if (/^(small|big|tiny|medium)?int|^integer|serial/.test(name)) {
    return "integer";
  }
  if (/^(real|double|float|numeric|decimal)/.test(name)) return "real";
  // Termix keeps both as text. A plugin with its own SQL may not.
  if (/^(timestamp|datetime)/.test(name)) return "time";
  if (/^jsonb?$/.test(name)) return "json";
  return "text";
}

function encodeValue(value: RowValue): unknown {
  if (typeof value === "bigint") {
    const small = Number(value);
    return Number.isSafeInteger(small) ? small : { n: value.toString() };
  }
  if (Buffer.isBuffer(value)) return { b: value.toString("base64") };
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value;
}

function decodeValue(value: unknown): RowValue {
  if (value === null) return null;
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
      return value;
    case "object": {
      const { b, n } = value as { b?: unknown; n?: unknown };
      if (typeof b === "string") return Buffer.from(b, "base64");
      if (typeof n === "string" && /^-?\d{1,20}$/.test(n)) return BigInt(n);
    }
  }
  throw damaged();
}

/** Rows as bytes, in pieces of a few hundred KB. */
export async function* encodeRows(
  rows: AsyncIterable<RowValue[]> | Iterable<RowValue[]>,
  onRow: () => void = () => {},
): AsyncGenerator<Buffer> {
  let parts: Buffer[] = [];
  let size = 0;
  for await (const row of rows) {
    const line = Buffer.from(JSON.stringify(row.map(encodeValue)) + "\n");
    if (line.length > MAX_LINE_BYTES) {
      throw new Error("A row is too big to back up");
    }
    parts.push(line);
    size += line.length;
    onRow();
    if (size >= FLUSH_BYTES) {
      yield Buffer.concat(parts);
      parts = [];
      size = 0;
    }
  }
  if (size > 0) yield Buffer.concat(parts);
}

/** Back to rows. Every row must have exactly `width` values. */
export async function* decodeRows(
  body: AsyncIterable<Buffer>,
  width: number,
): AsyncGenerator<RowValue[]> {
  let waiting: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    let from = 0;
    for (;;) {
      const end = chunk.indexOf(0x0a, from);
      if (end === -1) break;
      waiting.push(chunk.subarray(from, end));
      yield parseRow(Buffer.concat(waiting), width);
      waiting = [];
      size = 0;
      from = end + 1;
    }
    if (from < chunk.length) {
      waiting.push(Buffer.from(chunk.subarray(from)));
      size += chunk.length - from;
      if (size > MAX_LINE_BYTES)
        throw damaged("A row in the backup is too big");
    }
  }
  if (size > 0) throw damaged();
}

function parseRow(line: Buffer, width: number): RowValue[] {
  let row: unknown;
  try {
    row = JSON.parse(line.toString("utf8"));
  } catch {
    throw damaged();
  }
  if (!Array.isArray(row) || row.length !== width) throw damaged();
  return row.map(decodeValue);
}

const TIME =
  /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(:\d\d)?(?:\.(\d+))?)?\s*(Z|[+-]\d\d(?::?\d\d)?)?$/i;

/** One way to write a moment, in UTC. A time without a zone is UTC here. */
function plainTime(text: string): string | null {
  const [, date, minutes = "00:00", seconds = ":00", rest = "", zone] =
    TIME.exec(text.trim()) ?? [];
  if (!date) return null;
  let whole = `${date} ${minutes}${seconds}`;
  if (zone && !/^(z|[+-]00(:?00)?)$/i.test(zone)) {
    const offset = /^([+-]\d\d):?(\d\d)?$/.exec(zone)!;
    const moment = new Date(
      `${date}T${minutes}${seconds}${offset[1]}:${offset[2] ?? "00"}`,
    );
    if (Number.isNaN(moment.getTime())) return null;
    whole = moment.toISOString().slice(0, 19).replace("T", " ");
  }
  const fraction = rest.slice(0, 6).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

const asText = (value: RowValue): string => {
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  if (typeof value === "boolean") return value ? "1" : "0";
  return String(value);
};

/** Makes a value fit a column of another database type. */
export function convertValue(value: RowValue, kind: ColumnKind): RowValue {
  if (value === null) return null;
  switch (kind) {
    case "boolean":
      if (typeof value === "boolean") return value;
      if (typeof value === "number" || typeof value === "bigint") {
        return Number(value) !== 0;
      }
      return value === "1" || value === "true" || value === "t";
    case "integer":
      if (typeof value === "boolean") return value ? 1 : 0;
      if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
        const big = BigInt(value.trim());
        const small = Number(big);
        return Number.isSafeInteger(small) ? small : big;
      }
      if (typeof value === "number") return Math.trunc(value);
      if (typeof value === "bigint") return value;
      // SQLite lets any text into a number column. Nothing else does.
      return null;
    case "real": {
      if (typeof value === "boolean") return value ? 1 : 0;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    }
    case "bytes":
      return Buffer.isBuffer(value) ? value : Buffer.from(String(value));
    case "time":
      return plainTime(asText(value));
    case "json":
      try {
        JSON.parse(asText(value));
        return asText(value);
      } catch {
        return null;
      }
    default:
      return asText(value);
  }
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, inner]) => [key, sorted(inner)]),
  );
}

/** The same text for the same value, whichever database it was read from. */
export function commonText(value: RowValue, kind: ColumnKind): string | null {
  const fitted = convertValue(value, kind);
  if (fitted === null) return null;
  if (Buffer.isBuffer(fitted)) return fitted.toString("base64");
  // Databases order the keys of a JSON column their own way.
  if (kind === "json")
    return JSON.stringify(sorted(JSON.parse(String(fitted))));
  return asText(fitted);
}

/** Whether a value says the same after it was made to fit. */
export function sameValue(before: RowValue, after: RowValue): boolean {
  if (before === null || after === null) return before === after;
  if (before === after) return true;
  const [a, b] = [asText(before), asText(after)];
  if (a === b) return true;
  if (Buffer.isBuffer(before) || Buffer.isBuffer(after)) return false;
  if (typeof after === "number") return a.trim() !== "" && Number(a) === after;
  const time = plainTime(a);
  return time !== null && time === plainTime(b);
}
