import type { Request, Response } from "express";
import { DESKTOP_APP_ORIGIN } from "../../utils/cors-config.js";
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

/**
 * A whole site also gets downloads and its own dialogs. No popups: what one
 * opens would sit in a window at Termix's address.
 */
export const SITE_SANDBOX = [
  ...PAGE_SANDBOX,
  "allow-downloads",
  "allow-modals",
] as const;

/** One page Termix knows, or any site a host serves. */
export type PageKind = "page" | "site";

export function pageCsp(origin: string, kind: PageKind = "page"): string {
  const socket = origin.replace(/^http/, "ws");
  const site = kind === "site";
  return [
    ["sandbox", ...(site ? SITE_SANDBOX : PAGE_SANDBOX)],
    ["default-src", "'none'"],
    [
      "script-src",
      "'self'",
      "'unsafe-inline'",
      site ? "'unsafe-eval'" : "'wasm-unsafe-eval'",
      "blob:",
    ],
    ["style-src", "'self'", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:"],
    ["font-src", "'self'", "data:"],
    ["media-src", "'self'", "data:", "blob:"],
    // Older Safari does not count a socket as 'self'.
    ["connect-src", "'self'", socket, "data:", "blob:"],
    ["worker-src", "'self'", "blob:"],
    ["object-src", "'none'"],
    ...(site ? [["frame-src", "'self'", "data:", "blob:"]] : []),
    ["base-uri", site ? "'self'" : "'none'"],
    ["form-action", site ? "'self'" : "'none'"],
    // A site's own frames have a sandboxed parent, which 'self' never matches.
    ...(site ? [] : [["frame-ancestors", "'self'", DESKTOP_APP_ORIGIN]]),
  ]
    .map((directive) => directive.join(" "))
    .join("; ");
}

export function setPageHeaders(
  req: Request,
  res: Response,
  kind: PageKind = "page",
): void {
  res.setHeader(
    "Content-Security-Policy",
    pageCsp(getRequestOrigin(req), kind),
  );
  // frame-ancestors says who may frame it.
  res.removeHeader("X-Frame-Options");
  // The address holds the ticket.
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
}
