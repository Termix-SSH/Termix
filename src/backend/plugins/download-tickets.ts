/**
 * One use links for a plugin frame's big downloads. The frame can't save a
 * file itself and must not get the whole file in memory first, so the shell
 * asks for a ticket bound to one of the plugin's own GET routes and lets the
 * browser download from it. The ticket holds a frame token for that plugin,
 * so the route is checked the same way a frame's own request is. The URL
 * only ever carries the random ticket, which dies on first use or after a
 * minute.
 */

import crypto from "node:crypto";

export const DOWNLOAD_TICKET_QUERY_PARAM = "_download";
const TICKET_TTL_MS = 60_000;
const MAX_PATH_LENGTH = 2000;
const MAX_PER_SESSION = 20;

interface Ticket {
  pluginId: string;
  sessionId: string;
  target: string;
  token: string;
  expires: number;
}

const tickets = new Map<string, Ticket>();

function sweep(now: number): void {
  for (const [id, ticket] of tickets) {
    if (ticket.expires <= now) tickets.delete(id);
  }
}

/**
 * A plugin relative path with its query in one fixed form, or null when it
 * isn't a plain path under the plugin's own routes.
 */
export function downloadTarget(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw.length > MAX_PATH_LENGTH) return null;
  if (/[\\\u0000-\u001f\u007f#]/.test(raw)) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw, "http://plugin.invalid");
  } catch {
    return null;
  }
  const rawPath = raw.split("?")[0];
  const segments = rawPath.split("/").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "..";
    }
  });
  if (segments.some((part) => part === ".." || part === ".")) return null;
  parsed.searchParams.delete(DOWNLOAD_TICKET_QUERY_PARAM);
  parsed.searchParams.sort();
  const query = parsed.searchParams.toString();
  return `${parsed.pathname}${query ? `?${query}` : ""}`;
}

export function issueDownloadTicket(args: {
  pluginId: string;
  sessionId: string;
  target: string;
  token: string;
}): string | null {
  const now = Date.now();
  sweep(now);
  let live = 0;
  for (const ticket of tickets.values()) {
    if (ticket.sessionId === args.sessionId) live += 1;
  }
  if (live >= MAX_PER_SESSION) return null;
  const id = crypto.randomBytes(32).toString("base64url");
  tickets.set(id, { ...args, expires: now + TICKET_TTL_MS });
  return id;
}

/**
 * The frame token a ticket holds, when it is for this plugin and this exact
 * request. A ticket is gone after this call either way.
 */
export function consumeDownloadTicket(
  id: string,
  pluginId: string,
  requestUrl: string,
): string | null {
  const ticket = tickets.get(id);
  if (!ticket) return null;
  tickets.delete(id);
  if (ticket.expires <= Date.now()) return null;
  if (ticket.pluginId !== pluginId) return null;
  if (downloadTarget(requestUrl) !== ticket.target) return null;
  return ticket.token;
}

/** Test seam. */
export function resetDownloadTickets(): void {
  tickets.clear();
}
