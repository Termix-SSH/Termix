import type { RawData } from "ws";
import { isRecord } from "../../utils/values.js";

// Cap on a single decoded text frame. Control messages are tiny, and terminal
// input is bounded by what a person can type or paste.
const MAX_WS_MESSAGE_BYTES = 1024 * 1024;

function rawByteLength(raw: RawData): number {
  if (Buffer.isBuffer(raw)) return raw.length;
  if (Array.isArray(raw))
    return raw.reduce((sum, part) => sum + part.length, 0);
  if (raw instanceof ArrayBuffer) return raw.byteLength;
  return 0;
}

/** Parses a frame into `{ type, data }`, throwing on anything else. */
export function parseWsMessage(raw: RawData): { type: string; data: unknown } {
  if (rawByteLength(raw) > MAX_WS_MESSAGE_BYTES) {
    throw new Error("Message too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString());
  } catch {
    throw new Error("Invalid JSON");
  }
  if (!isRecord(parsed)) throw new Error("Message must be a JSON object");
  const { type, data } = parsed;
  if (typeof type !== "string") {
    throw new Error("Message type must be a string");
  }
  return { type, data };
}

/** A sane integer width or height, or 0 when the value is unusable. */
export function toTerminalDimension(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.floor(n);
  if (rounded < 1) return 0;
  return Math.min(rounded, 10000);
}
