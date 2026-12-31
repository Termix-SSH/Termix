import type { OutgoingAlert } from "./types.js";

/** Most of an answer a channel reads, for its error text or reply. */
export const MAX_REPLY_BYTES = 64 * 1024;

export const JSON_HEADERS = { "Content-Type": "application/json" };

export const str = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export const isHttp = (value: unknown) => /^https?:\/\//i.test(str(value));

export function linkUrl(alert: OutgoingAlert): string | undefined {
  const url = alert.link?.url;
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

/** The other end answered, and not with a yes. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/**
 * Shortens a message to what a service takes, keeping the mark as read line
 * at its end whole.
 */
export function fitText(
  text: string,
  max: number,
  measure: (value: string) => number = (value) => value.length,
): string {
  if (measure(text) <= max) return text;
  const tail = /\n\nMark as read: \S+$/.exec(text)?.[0] ?? "";
  // By code point, so a cut never leaves half a character.
  let head = Array.from(text.slice(0, text.length - tail.length));
  let result = text;
  while (head.length && measure(result) > max) {
    const over = Math.ceil((measure(result) - max) / 4);
    head = head.slice(0, Math.max(0, head.length - Math.max(1, over)));
    result = `${head.join("")}…${tail}`;
  }
  return result;
}

export const byteLength = (value: string) => Buffer.byteLength(value, "utf8");

/** The address a channel sends to, or an error when it was never saved. */
export function urlOf(config: Record<string, unknown>): string {
  const url = str(config.url);
  if (!url) throw new Error("Channel is missing a URL");
  return url;
}
