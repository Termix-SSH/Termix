/**
 * Table rows as text: one JSON array per line. JSON has no bytes and loses
 * precision on big whole numbers, so those two are written as small objects.
 */

import { damaged } from "./problem.js";

export type RowValue = null | string | number | bigint | boolean | Buffer;

/** What a column holds, the same names on every database type. */
export type ColumnKind = "text" | "integer" | "real" | "boolean" | "bytes";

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
    default:
      if (Buffer.isBuffer(value)) return value.toString("utf8");
      if (typeof value === "boolean") return value ? "1" : "0";
      return String(value);
  }
}
