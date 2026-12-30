import type { Request, Response } from "express";
import {
  consumeDownloadTicket,
  DOWNLOAD_TICKET_QUERY_PARAM,
} from "../plugins/download-tickets.js";
import {
  FRAME_TOKEN_QUERY_PARAM,
  readQueryParam,
  stripQueryParam,
} from "./auth-request.js";

/** A frame token that came in the address, where a header can't be sent. */
export interface QueryToken {
  token: string;
  /** From the shell's one use download link, not from a frame. */
  download: boolean;
}

/** Null when the address holds none, "refused" for a ticket that is no good. */
export function readQueryToken(
  req: Request,
  framePluginId: string,
): QueryToken | "refused" | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const token = readQueryParam(req, FRAME_TOKEN_QUERY_PARAM);
  if (token) return { token, download: false };
  const ticket = readQueryParam(req, DOWNLOAD_TICKET_QUERY_PARAM);
  if (!ticket) return null;
  // It holds a frame token for this plugin and this exact path.
  const held = consumeDownloadTicket(ticket, framePluginId, req.url);
  return held ? { token: held, download: true } : "refused";
}

/** Takes the token out of the address, so no route or log sees it. */
export function hideQueryToken(
  req: Request,
  res: Response,
  { download }: QueryToken,
): void {
  const param = download
    ? DOWNLOAD_TICKET_QUERY_PARAM
    : FRAME_TOKEN_QUERY_PARAM;
  if (typeof req.url === "string") {
    req.url = stripQueryParam(req.url, param);
  }
  if (typeof req.originalUrl === "string") {
    req.originalUrl = stripQueryParam(req.originalUrl, param);
  }
  // Express 4 / mock requests keep req.query as a plain object; Express 5
  // computes it from req.url via a getter.
  const queryDesc = Object.getOwnPropertyDescriptor(req, "query");
  if (queryDesc && "value" in queryDesc && req.query) {
    delete (req.query as Record<string, unknown>)[param];
  }
  res.setHeader("Referrer-Policy", "no-referrer");
  if (download) {
    // Opened by the shell, not a frame: always a file, never a page.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Disposition", "attachment");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  }
}
