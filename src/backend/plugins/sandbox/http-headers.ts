/** What of a request and an answer may cross between core and a plugin. */
import type { Request, Response } from "express";

/** Headers a plugin never sees: they would let it act as the user elsewhere. */
const STRIPPED_HEADERS = new Set([
  "cookie",
  "authorization",
  "x-api-key",
  "proxy-authorization",
]);

/** A Bearer value that is a Termix API key or session token. */
export function isTermixCredential(header: string): boolean {
  const token = header.replace(/^\s*Bearer\s+/i, "").trim();
  return /^tmx_/i.test(token) || /^eyJ[\w-]*\.[\w-]+\.[\w-]*$/.test(token);
}

/**
 * Whether a request body goes to the plugin as a stream. The plugin router
 * sets req.body to {} even when no parser read the body (multipart, raw), so
 * a body still unread is streamed rather than sent as that empty object.
 */
export function streamsBody(
  req: {
    body?: unknown;
    headers: Record<string, unknown>;
    readable?: boolean;
    readableEnded?: boolean;
  },
  rawRouter: boolean,
): boolean {
  if (!req.readable || req.readableEnded) return false;
  if (rawRouter || req.body === undefined) return true;
  return (
    req.headers["transfer-encoding"] !== undefined ||
    req.headers["content-length"] !== undefined
  );
}

export function safeHeaders(
  headers: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!STRIPPED_HEADERS.has(key.toLowerCase())) out[key] = value;
  }
  return out;
}

/**
 * Cookies a plugin may set and read: names starting with this prefix. Core's
 * own cookies never reach a plugin process.
 */
export function pluginCookiePrefix(pluginId: string): string {
  return `tmxp_${pluginId.replace(/[^A-Za-z0-9]/g, "_")}_`;
}

/** The request's Cookie header cut down to the plugin's own cookies. */
export function ownCookieHeader(
  header: unknown,
  prefix: string,
): string | undefined {
  if (typeof header !== "string") return undefined;
  const kept = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix) && part.includes("="));
  return kept.length ? kept.join("; ") : undefined;
}

/** Set-Cookie values naming only the plugin's own cookies, with no Domain. */
export function ownSetCookies(value: unknown, prefix: string): string[] {
  const list = Array.isArray(value) ? value : [value];
  return list.filter(
    (item): item is string =>
      typeof item === "string" &&
      item.startsWith(prefix) &&
      /^[^=;\s]+=/.test(item) &&
      !/;\s*domain\s*=/i.test(item),
  );
}

/**
 * The request's path as the plugin's own router sees it. Under a mounted
 * router.use("/p/:id", ...) Express has already cut the mount from req.url;
 * the plugin's router needs it back to match the same mount.
 */
export function pluginUrl(req: Request): string {
  const base = (req as Request & { termixPluginBase?: string })
    .termixPluginBase;
  if (base === undefined || req.baseUrl === base) return req.url;
  if (!req.baseUrl.startsWith(base)) return req.url;
  // Under a mount Express turns "/p/abc?x" into url "/?x"; keep the path the
  // browser asked for, without a slash it never sent.
  const sentPath = (req.originalUrl ?? "").split("?")[0];
  const url =
    (req.url === "/" || req.url.startsWith("/?")) && !sentPath.endsWith("/")
      ? req.url.slice(1)
      : req.url;
  return req.baseUrl.slice(base.length) + url;
}

export function validStatus(status: unknown): number {
  const n = Number(status);
  return Number.isInteger(n) && n >= 100 && n <= 599 ? n : 500;
}

/** Headers a browser applies to the whole site, not just to one answer. */
const SITE_HEADERS = new Set([
  "set-cookie",
  "set-cookie2",
  "clear-site-data",
  "strict-transport-security",
  "public-key-pins",
  "alt-svc",
  "nel",
  "report-to",
  "accept-ch",
  "critical-ch",
  "service-worker-allowed",
]);

/** What acts on the whole site stays with core's own routes. */
export function isSafeHeaderName(name: string): boolean {
  const lower = name.toLowerCase();
  return /^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(lower) && !SITE_HEADERS.has(lower);
}

/**
 * No allow-same-origin: a page a plugin serves gets an origin of its own, so
 * its scripts have no login, cookies or storage of Termix.
 */
export const PLUGIN_PAGE_SANDBOX =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock allow-modals";

/**
 * Adds the sandbox beside whatever policy the answer has. A browser applies
 * every policy, so the plugin's own one can't lift it. Browsers don't draw a
 * PDF in a sandbox, and one can't run scripts on the page's origin.
 */
export function boxPluginPage(res: Response): void {
  const type = String(res.getHeader("Content-Type") ?? "");
  if (/^application\/pdf$/i.test(type)) return;
  const own = res.getHeader("Content-Security-Policy");
  const policies = (Array.isArray(own) ? own : [own])
    .filter((policy) => policy !== undefined)
    .map(String);
  res.setHeader("Content-Security-Policy", [...policies, PLUGIN_PAGE_SANDBOX]);
}
