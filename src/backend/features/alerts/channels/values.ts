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

/** The address a channel sends to, or an error when it was never saved. */
export function urlOf(config: Record<string, unknown>): string {
  const url = str(config.url);
  if (!url) throw new Error("Channel is missing a URL");
  return url;
}
