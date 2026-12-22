import type { IncomingMessage, OutgoingHttpHeaders } from "node:http";
import { pipeline, type Readable } from "node:stream";
import zlib from "node:zlib";
import type { Request, Response } from "express";
import {
  openUpstream,
  picked,
  readBody,
  upstreamUrl,
  type PageRequest,
  type PageSite,
  type PageUpstream,
} from "./forward.js";
import { OWN_PATH, pageHead, PAGE_HEADERS, PAGE_NOTE } from "./page-script.js";
import { rewriteCss, rewriteHtml, rewriteJs } from "./rewrite.js";
import type { SiteState } from "./site-state.js";
import type { PageTicket } from "./tickets.js";

/**
 * A whole site under a ticket path, for a page Termix knows nothing about.
 * Its cookies and storage stay on the server, its addresses are changed to go
 * through the ticket, and only its own server is ever asked for anything.
 */

/** Some sites take their time to answer, and then stream for hours. */
const FIRST_BYTE_MS = 2 * 60_000;
const QUIET_MS = 10 * 60_000;
/** Text bigger than this goes on as it is. */
const MAX_REWRITE_BYTES = 8 * 1024 * 1024;
const MAX_OWN_BODY = 5 * 1024 * 1024;
const MAX_HEADERS_BYTES = 16 * 1024;

const PASS_UP = [
  "accept",
  "accept-language",
  "content-language",
  "content-type",
  "if-match",
  "if-modified-since",
  "if-none-match",
  "if-range",
  "if-unmodified-since",
  "range",
  "user-agent",
] as const;

const PASS_DOWN = [
  "accept-ranges",
  "content-disposition",
  "content-encoding",
  "content-language",
  "content-length",
  "content-range",
  "content-type",
  "etag",
  "last-modified",
  "retry-after",
  "vary",
] as const;

/**
 * A site's own x- headers reach its page. Not the ones a web server in front
 * of Termix would act on, like X-Accel-Redirect.
 */
const CUSTOM_DOWN =
  /^x-(?!accel|sendfile|lighttpd|litespeed|reproxy|termix|frame|content-type|xss|forwarded|real-ip|dns|permitted|ua|robots)[a-z0-9-]+$/;

/** Headers a browser never lets a page set either. */
const NOT_FROM_PAGE =
  /^(?:accept-charset|accept-encoding|connection|content-length|cookie2?|date|expect|forwarded|host|keep-alive|origin|referer|te|trailer|transfer-encoding|upgrade|via|(?:proxy|sec|x-forwarded|x-termix)-.*)$/;

/** Why a page can't be shown. The tab has the words for each. */
export type SiteProblem =
  "expired" | "unreachable" | "elsewhere" | "login" | "login-kind";

const PROBLEM_TEXT: Record<SiteProblem, string> = {
  expired: "Open this page from Termix again.",
  unreachable: "The page did not answer.",
  elsewhere: "This page leads to another server, which Termix does not open.",
  login: "This page asks for a login. Open it in Termix.",
  "login-kind": "This page asks for a kind of login Termix can't pass on.",
};

export interface SiteOptions<T> {
  state: (ticket: PageTicket<T>) => SiteState;
  /** The path of this ticket as the browser has it. */
  prefix: (ticket: PageTicket<T>) => string;
  socketPath: (ticket: PageTicket<T>) => string;
  /** Other origins that are this same server, like its address in the LAN. */
  aliases: (ticket: PageTicket<T>) => string[];
}

/** Whether the browser shows the answer as a page, not a file or a call. */
function isNavigation(req: Request): boolean {
  const dest = req.headers["sec-fetch-dest"];
  if (dest) return ["document", "iframe", "frame"].includes(String(dest));
  // Browsers leave that out without https. A call says so in its Accept.
  return /^text\/html,application\/xhtml\+xml/.test(req.headers.accept ?? "");
}

function sendProblem(
  req: Request,
  res: Response,
  status: number,
  problem: SiteProblem,
  url?: string,
): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.status(status);
  if (!isNavigation(req)) {
    res.json({ error: PROBLEM_TEXT[problem], code: problem });
    return;
  }
  const message = JSON.stringify({ termixPage: "problem", problem, url });
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(
    `<!doctype html><meta name="color-scheme" content="light dark"><title>Termix</title><p>${PROBLEM_TEXT[problem]}</p>` +
      `<script>if (parent !== window) parent.postMessage(${message.replace(/</g, "\\u003c")}, "*");</script>`,
  );
}

/** The page's own headers, which came packed in one. */
export function unpackHeaders(value: unknown): OutgoingHttpHeaders {
  if (typeof value !== "string" || value.length > MAX_HEADERS_BYTES) return {};
  const headers: OutgoingHttpHeaders = {};
  try {
    const own = JSON.parse(decodeURIComponent(value)) as object;
    for (const [key, text] of Object.entries(own ?? {})) {
      const name = key.toLowerCase();
      if (!/^[a-z0-9!#$%&'*+.^_|~-]+$/.test(name)) continue;
      if (NOT_FROM_PAGE.test(name) || typeof text !== "string") continue;
      if (/[^\t\x20-\x7e\x80-\xff]/.test(text)) continue;
      headers[name] = text;
    }
  } catch {
    return {};
  }
  return headers;
}

function originOf(url: string): string {
  return new URL(url).origin;
}

function acceptEncoding(req: Request): string {
  const wanted = String(req.headers["accept-encoding"] ?? "");
  return (
    ["gzip", "deflate", "br"]
      .filter((name) => new RegExp(`\\b${name}\\b`).test(wanted))
      .join(", ") || "identity"
  );
}

function decoded(answer: IncomingMessage): Readable | null {
  const encoding = String(answer.headers["content-encoding"] ?? "")
    .trim()
    .toLowerCase();
  if (!encoding || encoding === "identity") return answer;
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? zlib.createGunzip()
      : encoding === "br"
        ? zlib.createBrotliDecompress()
        : encoding === "deflate"
          ? zlib.createInflate()
          : null;
  if (!decoder) return null;
  // Errors arrive on the decoder, which the reader listens to.
  pipeline(answer, decoder, () => undefined);
  return decoder;
}

type Rewrite = (text: string) => string;

/** Changes the text and sends it, or sends it as it is when it is too big. */
function sendRewritten(source: Readable, res: Response, change: Rewrite): void {
  let chunks: Buffer[] = [];
  let size = 0;
  const onData = (chunk: Buffer) => {
    chunks.push(chunk);
    size += chunk.length;
    if (size <= MAX_REWRITE_BYTES) return;
    source.off("data", onData);
    source.off("end", onEnd);
    res.write(Buffer.concat(chunks));
    chunks = [];
    source.pipe(res);
  };
  const onEnd = () => {
    const text = Buffer.concat(chunks).toString("latin1");
    res.end(Buffer.from(change(text), "latin1"));
  };
  source.on("data", onData);
  source.on("end", onEnd);
  source.on("error", () => res.destroy());
}

export function createPageSite<T>(options: SiteOptions<T>): PageSite<T> {
  const loginHeader = (state: SiteState): OutgoingHttpHeaders =>
    state.login
      ? {
          authorization: `Basic ${Buffer.from(
            `${state.login.username}:${state.login.password}`,
          ).toString("base64")}`,
        }
      : {};

  const cookieHeader = (state: SiteState, path: string) => {
    const cookie = state.cookies.header(path);
    return cookie ? { cookie } : {};
  };

  /** A Location on this server as the browser has it, or null elsewhere. */
  const ownAddress = (
    ticket: PageTicket<T>,
    location: string,
    from: URL,
  ): string | null => {
    let to: URL;
    try {
      to = new URL(location, from);
    } catch {
      return null;
    }
    const own = [from.origin, ...options.aliases(ticket)];
    if (!own.includes(to.origin) || to.username || to.password) return null;
    return options.prefix(ticket) + to.pathname + to.search + to.hash;
  };

  /** Cookies and storage the page's script reads and writes. */
  const answerOwn = async ({ ticket, req, res, path }: PageRequest<T>) => {
    const state = options.state(ticket);
    const what = path.slice(OWN_PATH.length);
    const body = await readBody(req, MAX_OWN_BODY);
    if (!body) return void res.status(413).end();
    if (what === "cookie") {
      const at = String(req.query.path ?? "/");
      if (req.method === "POST") {
        state.cookies.setFromPage(body.toString("utf8"), at);
      }
      res.type("text/plain").send(state.cookies.visible(at));
      return;
    }
    if (req.method === "POST" && (what === "local" || what === "session")) {
      try {
        state[what].apply(JSON.parse(body.toString("utf8")));
      } catch {
        return void res.status(400).end();
      }
      return void res.status(204).end();
    }
    res.status(404).end();
  };

  const rewriterFor = (
    request: PageRequest<T>,
    answer: IncomingMessage,
    upstream: PageUpstream,
  ): Rewrite | null => {
    const { ticket, req, path, search } = request;
    if (req.method === "HEAD" || answer.statusCode === 204) return null;
    if (answer.statusCode === 206 || answer.statusCode === 304) return null;
    const type = String(answer.headers["content-type"] ?? "").toLowerCase();
    if (/utf-?16|utf-?32/.test(type)) return null;
    const prefix = options.prefix(ticket);
    if (/^text\/css\b/.test(type)) return (text) => rewriteCss(text, prefix);
    if (/^(?:text|application)\/(?:x-)?(?:java|ecma)script\b/.test(type)) {
      return rewriteJs;
    }
    const html = !type || /^(?:text\/html|application\/xhtml)/.test(type);
    if (!html || !isNavigation(req)) return null;
    const state = options.state(ticket);
    state.page = path + search;
    return (text) =>
      rewriteHtml(text, {
        prefix,
        base: prefix + path + search,
        head: pageHead({
          prefix,
          socket: options.socketPath(ticket),
          ticket: ticket.id,
          own: [originOf(upstream.url), ...options.aliases(ticket)].map(
            (origin) => new URL(origin).host,
          ),
          cookie: state.cookies.visible(path),
          local: state.local.all(),
          session: state.session.all(),
        }),
      });
  };

  const pass = (
    request: PageRequest<T>,
    answer: IncomingMessage,
    upstream: PageUpstream,
    url: URL,
  ): void => {
    const { ticket, req, res, path } = request;
    const state = options.state(ticket);
    const status = answer.statusCode ?? 502;
    const problem = (code: number, why: SiteProblem, to?: string) => {
      answer.resume();
      sendProblem(req, res, code, why, to);
    };
    if (state.cookies.store(answer.headers["set-cookie"], path)) {
      res.setHeader(PAGE_NOTE, "cookies");
    }
    if (status === 401 && isNavigation(req)) {
      const asked = String(answer.headers["www-authenticate"] ?? "");
      if (/\bbasic\b/i.test(asked)) {
        state.login = null;
        return problem(401, "login");
      }
      if (/\b(?:digest|ntlm|negotiate)\b/i.test(asked)) {
        return problem(401, "login-kind");
      }
    }

    const { location } = answer.headers;
    if (location) {
      const to = ownAddress(ticket, location, url);
      if (to) res.setHeader("Location", to);
      else if (status >= 300 && status < 400) {
        return problem(502, "elsewhere", location.slice(0, 500));
      }
    }
    res.status(status);
    res.removeHeader("X-Content-Type-Options");
    res.setHeader("Access-Control-Expose-Headers", "*");
    for (const [name, value] of Object.entries(
      picked(answer.headers, PASS_DOWN),
    )) {
      res.setHeader(name, value as string);
    }
    for (const [name, value] of Object.entries(answer.headers)) {
      if (value !== undefined && CUSTOM_DOWN.test(name)) {
        res.setHeader(name, value);
      }
    }
    const refresh = /^(\s*[\d.]+\s*[;,]\s*url\s*=\s*)(.+)$/i.exec(
      String(answer.headers.refresh ?? ""),
    );
    if (refresh) {
      const to = ownAddress(ticket, refresh[2].replace(/["']/g, ""), url);
      if (to) res.setHeader("Refresh", refresh[1] + to);
    }

    answer.on("error", () => res.destroy());
    const change = rewriterFor(request, answer, upstream);
    const source = change ? decoded(answer) : null;
    if (change && source) {
      for (const name of [
        "Content-Length",
        "Content-Encoding",
        "Accept-Ranges",
        "ETag",
      ]) {
        res.removeHeader(name);
      }
      return sendRewritten(source, res, change);
    }
    answer.pipe(res);
  };

  return {
    refuse(req, res, status) {
      sendProblem(req, res, status, status === 403 ? "expired" : "unreachable");
    },

    socketHeaders(ticket, request, path) {
      const state = options.state(ticket);
      const agent = request.headers["user-agent"];
      return {
        ...loginHeader(state),
        ...cookieHeader(state, path),
        ...(agent ? { "user-agent": agent } : {}),
        ...picked(request.headers, ["sec-websocket-extensions"]),
      };
    },

    async handle(request) {
      const { ticket, req, res, path, search } = request;
      // In a window of its own the page could pass itself off as Termix,
      // since that window shows Termix's address.
      if (req.headers["sec-fetch-dest"] === "document") {
        return sendProblem(req, res, 403, "expired");
      }
      if (path.startsWith(OWN_PATH)) return answerOwn(request);

      const hasBody =
        Number(req.headers["content-length"] ?? 0) > 0 ||
        req.headers["transfer-encoding"] !== undefined;
      const state = options.state(ticket);
      const send = async (again: boolean): Promise<void> => {
        const failed = () => sendProblem(req, res, 502, "unreachable");
        let upstream: PageUpstream;
        try {
          upstream = await request.upstream(again);
        } catch {
          return failed();
        }
        const origin = originOf(upstream.url);
        const url = upstreamUrl(upstream.url, path, search);
        const headers: OutgoingHttpHeaders = {
          ...picked(req.headers, PASS_UP),
          "accept-encoding": acceptEncoding(req),
          referer: origin + state.page,
          ...(req.headers.origin ? { origin } : {}),
          ...loginHeader(state),
          ...unpackHeaders(req.headers[PAGE_HEADERS]),
          ...cookieHeader(state, path),
        };
        if (hasBody && req.headers["content-length"]) {
          headers["content-length"] = req.headers["content-length"];
        }
        const outgoing = openUpstream(
          upstream,
          req.method,
          url,
          headers,
          FIRST_BYTE_MS,
        );
        let answered = false;
        outgoing.on("error", () => {
          if (res.destroyed || answered) return void res.destroy();
          // A kept connection or the tunnel may just have closed.
          if (!again && !hasBody) return void send(true);
          failed();
        });
        res.on("close", () => outgoing.destroy());
        outgoing.on("response", (answer) => {
          answered = true;
          outgoing.setTimeout(QUIET_MS);
          pass(request, answer, upstream, url);
        });
        if (hasBody) {
          req.on("error", () => outgoing.destroy());
          req.pipe(outgoing);
        } else {
          outgoing.end();
        }
      };
      await send(false);
    },
  };
}
