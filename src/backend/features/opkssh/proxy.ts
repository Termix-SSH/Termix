import type { Request, Response } from "express";
import { AUTH_TIMEOUT_MS, type AuthSession } from "./auth-session.js";
import { normalizeSelectOpParam, rewriteOpksshHtml } from "./html.js";
import { fetchLocal, type LocalResponse } from "./local-listener.js";
import { sendResultPage } from "./result-page.js";

/** Termix only passes a feature cookies whose names start with this. */
export const COOKIE_PREFIX = "tmxp_opkssh_";
export const REQUEST_COOKIE = `${COOKIE_PREFIX}request_id`;

const MAX_HOPS = 4;

/** Where one sign-in's pages live for the browser. */
export interface ProxyPaths {
  base: string;
  chooser: string;
  callback: string;
}

/** OPKSSH's own cookies from the browser, with their real names back. */
export function upstreamCookies(header: unknown): string | undefined {
  if (typeof header !== "string") return undefined;
  const kept = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(COOKIE_PREFIX))
    .map((part) => part.slice(COOKIE_PREFIX.length))
    .filter((part) => !part.startsWith("request_id="));
  return kept.length ? kept.join("; ") : undefined;
}

/** Whether a URL's hostname is this server's loopback. */
export function isLocalHostname(hostname: string): boolean {
  return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(hostname);
}

function httpUrl(value: string): URL | null {
  return /^https?:\/\//i.test(value) && URL.canParse(value)
    ? new URL(value)
    : null;
}

/** What the local listener sees: the request without Termix's own cookies. */
function upstreamHeaders(
  req: Request,
  port: number,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {
    ...(req.headers as Record<string, string | string[]>),
    host: `127.0.0.1:${port}`,
  };
  // In process the router sees core's session cookie and headers; none of
  // them may reach OPKSSH's listener.
  delete headers.cookie;
  delete headers.authorization;
  delete headers["x-api-key"];
  const cookie = upstreamCookies(req.headers.cookie);
  if (cookie) headers.cookie = cookie;
  return headers;
}

/** Passes the browser's request on to a listener of this sign-in. */
export function forward(
  req: Request,
  port: number,
  targetPath: string,
): Promise<LocalResponse> {
  // A body the parsers left alone goes on as it came.
  const unread =
    req.method !== "GET" && req.method !== "HEAD" && !req.readableEnded;
  return fetchLocal(`http://127.0.0.1:${port}${targetPath}`, {
    method: req.method,
    headers: upstreamHeaders(req, port),
    body: unread ? req : undefined,
  });
}

/** A redirect of OPKSSH, as the browser has to follow it. */
function browserLocation(
  location: string,
  own: string,
  session: AuthSession,
  paths: ProxyPaths,
): string {
  if (location.startsWith("/")) return `${own}${location}`;
  const target = httpUrl(location);
  if (!target || !isLocalHostname(target.hostname)) return location;
  const port = Number(target.port);
  const toCallback =
    port === session.callbackPort ||
    (port !== session.localPort && /login|callback/.test(target.pathname));
  const base = toCallback ? paths.callback : paths.chooser;
  return `${base}${target.pathname}${target.search}`;
}

/**
 * Scopes OPKSSH's cookies to the proxied callback, where the state cookie
 * set by /login has to arrive.
 */
function browserCookie(raw: string, paths: ProxyPaths): string {
  const kept = raw
    .trim()
    .split(";")
    .filter((part) => !/^\s*(domain|path)=/i.test(part))
    .join(";");
  return `${COOKIE_PREFIX}${kept}; Path=${paths.base}/callback/`;
}

function isResultPage(targetPath: string, response: LocalResponse): boolean {
  const type = String(response.headers["content-type"] ?? "text/plain");
  const redirect = response.status >= 300 && response.status < 400;
  return (
    targetPath.startsWith("/login-callback") &&
    !redirect &&
    /^text\/(html|plain)/.test(type)
  );
}

/** The text of an HTML page, for an error OPKSSH served. */
function stripTags(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

/** Answers the browser with what a listener said, its addresses made ours. */
export function reply(
  res: Response,
  response: LocalResponse,
  options: {
    session: AuthSession;
    paths: ProxyPaths;
    /** The proxied prefix this request came in on. */
    own: string;
    targetPath: string;
    onState: (state: string) => void;
    warn: (message: string) => void;
  },
): void {
  const { session, paths, own, targetPath } = options;
  const { requestId } = session;
  const { status } = response;

  const location = String(response.headers.location ?? "");
  const outside = httpUrl(location);
  if (outside && !isLocalHostname(outside.hostname)) {
    const state = outside.searchParams.get("state");
    if (state) options.onState(state);
  }

  // Survives the identity provider round trip, for when OPKSSH redirects
  // with script and no state was captured.
  res.cookie(REQUEST_COOKIE, requestId, {
    path: `${paths.base}/`,
    httpOnly: true,
    sameSite: "lax",
    maxAge: AUTH_TIMEOUT_MS,
  });
  const cookies = response.headers["set-cookie"] ?? [];
  for (const raw of cookies) {
    res.append("set-cookie", browserCookie(raw, paths));
  }

  // OPKSSH ends the sign-in with its own page; show the Termix one.
  if (isResultPage(targetPath, response)) {
    const ok = status < 300;
    const detail = ok ? undefined : stripTags(response.body.toString("utf8"));
    const broken = status >= 500;
    if (detail && broken) options.warn(`OPKSSH sign-in failed: ${detail}`);
    sendResultPage(res, status, {
      ok,
      detail: broken ? undefined : detail,
      requestId: ok ? undefined : requestId,
    });
    return;
  }

  for (const [key, value] of Object.entries(response.headers)) {
    if (value === undefined) continue;
    if (["transfer-encoding", "set-cookie", "location"].includes(key)) continue;
    res.setHeader(key, value);
  }
  if (location) {
    res.setHeader("location", browserLocation(location, own, session, paths));
  }
  const html = String(response.headers["content-type"] ?? "").includes(
    "text/html",
  );
  res
    .status(status)
    .send(
      html
        ? rewriteOpksshHtml(response.body.toString("utf8"), own)
        : response.body,
    );
}

/** The query for OPKSSH's /select, with the provider named its way. */
function selectQuery(session: AuthSession, targetPath: string): string {
  const start = targetPath.indexOf("?");
  if (start < 0) return "";
  const params = new URLSearchParams(targetPath.slice(start + 1));
  const op = params.get("op");
  if (op) params.set("op", normalizeSelectOpParam(op, session.providers));
  return `?${params.toString()}`;
}

export interface SelectResult {
  /** Where OPKSSH sends the browser, or null when it gave no address. */
  target: URL | null;
  local: boolean;
  response: LocalResponse;
}

/** Picks a provider at OPKSSH and follows it to the address it ends at. */
export async function select(
  session: AuthSession,
  targetPath: string,
): Promise<SelectResult> {
  let url = `http://127.0.0.1:${session.localPort}/select/${selectQuery(session, targetPath)}`;
  for (let hop = 0; ; hop++) {
    const response = await fetchLocal(url, {
      headers: { host: new URL(url).host },
    });
    const redirect = response.status >= 300 && response.status < 400;
    const location = redirect ? String(response.headers.location ?? "") : "";
    if (!location.startsWith("/") || hop === MAX_HOPS) {
      const target = httpUrl(location);
      return {
        target,
        local: !!target && isLocalHostname(target.hostname),
        response,
      };
    }
    url = new URL(location, url).href;
  }
}
