/**
 * Security headers for every response the backend sends. The nginx configs
 * carry the same values for the files nginx serves itself, and the desktop
 * build gets the app policy as a meta tag (see vite.config.ts). Tests keep all
 * three in step with this file.
 */

import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";

export const HSTS_VALUE = "max-age=31536000";
/** @public read by scripts/check-nginx-headers.cjs */
export const COOP_VALUE = "same-origin";

export const COMMON_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

/**
 * An RDP session can send this computer's microphone, so the app's own page
 * may ask for it. Every other response keeps it off, and a frame only gets it
 * from the page around it, which never hands it on.
 */
export const APP_PERMISSIONS_POLICY =
  "camera=(), microphone=(self), geolocation=(), payment=(), usb=()";

/** Hash token for a frame page's inline import map, like 'sha256-...'. */
export type ScriptHash = string;

/** The desktop app's local backend, which the shell also loads from. */
const DESKTOP_LOCAL = ["http://localhost:*", "http://127.0.0.1:*"];

function joinPolicy(directives: [string, string[]][]): string {
  return directives
    .map(([name, sources]) => [name, ...sources].join(" "))
    .join("; ");
}

function appDirectives(extra: string[] = []): [string, string[]][] {
  return [
    ["default-src", ["'self'", ...extra]],
    ["script-src", ["'self'", "'wasm-unsafe-eval'", ...extra]],
    ["style-src", ["'self'", ...extra]],
    ["img-src", ["'self'", "data:", "blob:", "http:", "https:"]],
    ["font-src", ["'self'", "data:", ...extra]],
    ["connect-src", ["'self'", "http:", "https:", "ws:", "wss:"]],
    ["media-src", ["'self'", "data:", "blob:", "http:", "https:"]],
    ["worker-src", ["'self'", "blob:", ...extra]],
    ["frame-src", ["http:", "https:"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["form-action", ["'self'"]],
  ];
}

/**
 * Reported, not enforced: script sinks that got a plain string. The one policy
 * is in src/ui/lib/strict-csp.ts. Reports land in the page's own diagnostics
 * through the securitypolicyviolation event, so no route takes them. A meta
 * tag can't carry this, so the desktop sends it in electron/app-protocol.cjs.
 */
export const APP_REPORT_ONLY_CSP =
  "require-trusted-types-for 'script'; trusted-types default";

/** CSP for the app shell (index.html). */
export function appCsp(): string {
  return joinPolicy([...appDirectives(), ["frame-ancestors", ["'none'"]]]);
}

/**
 * The desktop loads index.html from file://, where only a meta tag works, and
 * pulls plugin bundles from its local backend. frame-ancestors is ignored in
 * a meta tag, so it is left out. On the web the stricter header also applies.
 * vite.config.ts writes the tag.
 */
export function desktopMetaCsp(): string {
  return joinPolicy(appDirectives(DESKTOP_LOCAL));
}

/**
 * The desktop app loads frames from its embedded backend at localhost, but
 * core and plugins dial that backend's sockets at 127.0.0.1
 * (connection-origin.ts), and CSP compares host names as written.
 */
function desktopSocketAlias(ws: string, desktop?: boolean): string[] {
  const url = new URL(ws);
  if (!desktop || url.protocol !== "ws:") return [];
  if (url.hostname !== "localhost") return [];
  url.hostname = "127.0.0.1";
  return [url.href];
}

/** Where a plugin frame may load from and talk to. */
interface PluginFrameCspInput {
  /** Server root as the browser sees it, like https://host/base. */
  baseUrl: string;
  pluginId: string;
  /** Hash of the frame page's inline import map. */
  hash: ScriptHash | null;
  /** Pages allowed to embed the frame besides the server itself. */
  ancestors?: string[];
  /** Served by the desktop app's embedded backend. */
  desktop?: boolean;
}

/**
 * CSP for the page a sandboxed plugin view runs in. Code, styles and fonts
 * come only from that plugin's own asset folder and core's shared frame
 * runtime, and requests go only to its own routes and sockets.
 */
export function pluginFrameCsp(input: PluginFrameCspInput): string {
  const base = input.baseUrl.replace(/(?<!\/)\/+$/, "");
  const id = encodeURIComponent(input.pluginId);
  const assets = `${base}/plugin-assets/${id}/`;
  // Core's shared frame runtime, the same build for every plugin.
  const runtime = `${base}/plugin-assets/_runtime/`;
  const api = `${base}/plugin-api/${id}/`;
  const ws = `${base.replace(/^http/, "ws")}/plugin-ws/${id}/`;
  const origin = new URL(base).origin;
  return joinPolicy([
    ["default-src", ["'none'"]],
    [
      "script-src",
      [
        assets,
        runtime,
        "'wasm-unsafe-eval'",
        ...(input.hash ? [input.hash] : []),
      ],
    ],
    ["style-src", [assets, runtime, "'unsafe-inline'"]],
    ["font-src", [assets, runtime, "data:"]],
    // Nothing a frame shows may come from, or send data to, another site:
    // pictures come through /plugins/<id>/image, other sites' pages through
    // a view the shell draws (web-view-grants.ts). It may still frame pages
    // its own routes serve.
    ["img-src", [assets, runtime, "data:", "blob:"]],
    ["media-src", [assets, "data:", "blob:"]],
    // blob: and data: URLs are the frame's own, in memory: the shim reads
    // an <a download> link's file back with fetch() to hand it to the shell.
    [
      "connect-src",
      [
        assets,
        api,
        ws,
        ...desktopSocketAlias(ws, input.desktop),
        "blob:",
        "data:",
      ],
    ],
    ["worker-src", ["blob:"]],
    ["frame-src", [assets, api]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["form-action", ["'none'"]],
    ["frame-ancestors", [origin, ...(input.ancestors ?? [])]],
  ]);
}

/** CSP for core JSON routes: nothing may load or frame them. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

/**
 * Default for plugin routes and assets. A plugin page (status page, login
 * result) sets its own policy, which replaces this one.
 */
export const PLUGIN_CSP =
  "object-src 'none'; base-uri 'none'; frame-ancestors 'self'";

/**
 * Default for plugin routes answered to the plugin's own sandboxed frame.
 * Sandboxed frames have an opaque origin that never matches 'self', so
 * frame-ancestors is omitted only once the request proved possession of a
 * valid plugin-scoped frame token.
 */
export const PLUGIN_FRAME_CSP = "object-src 'none'; base-uri 'none'";

const PLUGIN_PREFIXES = ["/plugin-api/", "/plugin-assets/", "/plugin-ws/"];

function isPluginPath(urlPath: string): boolean {
  return PLUGIN_PREFIXES.some((prefix) => urlPath.startsWith(prefix));
}

/** The plugin id a /plugin-api path routes to, decoded like the router does. */
function pluginApiId(urlPath: string): string | null {
  if (!urlPath.startsWith("/plugin-api/")) return null;
  const segment = urlPath.slice("/plugin-api/".length).split("/")[0];
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** A request that arrived over TLS, directly or through the local proxy. */
export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const header = req.headers?.["x-forwarded-proto"];
  const forwarded = Array.isArray(header) ? header[0] : header;
  return forwarded?.split(",")[0].trim().toLowerCase() === "https";
}

// Browsers treat loopback as a secure context, so COOP still applies there.
function isLoopbackHost(hostname: string | undefined): boolean {
  const host = (hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "::1" || host.startsWith("127.");
}

const IMPORT_MAP = /<script type="importmap">([\s\S]*?)<\/script>/;

/** Hash of the inline import map in a frame page, or null if none. */
export function importMapHashFromHtml(html: string): ScriptHash | null {
  const match = IMPORT_MAP.exec(html);
  if (!match) return null;
  const digest = crypto
    .createHash("sha256")
    .update(match[1], "utf8")
    .digest("base64");
  return `'sha256-${digest}'`;
}

/**
 * Sets the common headers and a CSP chosen by path. Responses that send the
 * app shell call setAppShellHeaders to swap in the app policy. Built-in
 * features never serve pages, so their routes get the core API policy.
 */
export function securityHeadersMiddleware(
  isBuiltIn: (id: string) => boolean = () => false,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.removeHeader("X-Powered-By");
    for (const [name, value] of Object.entries(COMMON_HEADERS)) {
      res.setHeader(name, value);
    }
    if (isSecureRequest(req)) {
      res.setHeader("Strict-Transport-Security", HSTS_VALUE);
    }
    if (isSecureRequest(req) || isLoopbackHost(req.hostname)) {
      res.setHeader("Cross-Origin-Opener-Policy", COOP_VALUE);
    }
    const apiId = pluginApiId(req.path);
    if (isPluginPath(req.path) && !(apiId !== null && isBuiltIn(apiId))) {
      res.setHeader("Content-Security-Policy", PLUGIN_CSP);
    } else {
      res.setHeader("Content-Security-Policy", API_CSP);
      res.setHeader("X-Frame-Options", "DENY");
    }
    next();
  };
}

export function setAppShellHeaders(res: Response): void {
  res.setHeader("Content-Security-Policy", appCsp());
  res.setHeader("Content-Security-Policy-Report-Only", APP_REPORT_ONLY_CSP);
  res.setHeader("Permissions-Policy", APP_PERMISSIONS_POLICY);
  res.setHeader("X-Frame-Options", "DENY");
}
