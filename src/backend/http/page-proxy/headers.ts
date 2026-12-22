import type { Request, Response } from "express";
import { getRequestOrigin } from "../../utils/request-origin.js";

/**
 * Headers for every answer of a page Termix proxies. The page comes from
 * Termix's own address, so without the sandbox it would run as Termix and
 * could use the login. The sandbox gives it an origin of its own, with no
 * Termix cookie or storage, also when its address is opened in a tab.
 */

/** The same list the iframe has. Never add allow-same-origin. */
export const PAGE_SANDBOX = [
  "allow-scripts",
  "allow-forms",
  "allow-pointer-lock",
] as const;

export function pageCsp(origin: string): string {
  const socket = origin.replace(/^http/, "ws");
  return [
    ["sandbox", ...PAGE_SANDBOX],
    ["default-src", "'none'"],
    ["script-src", "'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", "blob:"],
    ["style-src", "'self'", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:"],
    ["font-src", "'self'", "data:"],
    ["media-src", "'self'", "data:", "blob:"],
    // Older Safari does not count a socket as 'self'.
    ["connect-src", "'self'", socket, "data:", "blob:"],
    ["worker-src", "'self'", "blob:"],
    ["object-src", "'none'"],
    ["base-uri", "'none'"],
    ["form-action", "'none'"],
    ["frame-ancestors", "'self'"],
  ]
    .map((directive) => directive.join(" "))
    .join("; ");
}

export function setPageHeaders(req: Request, res: Response): void {
  res.setHeader("Content-Security-Policy", pageCsp(getRequestOrigin(req)));
  // frame-ancestors says who may frame it.
  res.removeHeader("X-Frame-Options");
  // The address holds the ticket.
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
}
