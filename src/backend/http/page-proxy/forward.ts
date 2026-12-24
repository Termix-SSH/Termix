import http, {
  type IncomingMessage,
  type OutgoingHttpHeaders,
} from "node:http";
import https from "node:https";
import type { Duplex } from "node:stream";
import type { Request, Response } from "express";
import { setPageHeaders } from "./headers.js";
import type { PageTicket, PageTickets } from "./tickets.js";

/**
 * Passes a proxied page's requests to the one server its launch named. The
 * page picks a path and nothing else: the server, its login and the headers
 * sent there are Termix's, and no cookie goes either way. A page Termix knows
 * has an allowlist of paths. A whole site (site.ts) may ask for any path.
 */

const TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 256 * 1024;
/** The first socket message is checked, and anything bigger is refused. */
const MAX_FIRST_FRAME = 64 * 1024;

const PASS_REQUEST = ["accept", "content-type"];
const PASS_RESPONSE = ["content-type", "content-length", "link"];
const PASS_UPGRADE = [
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-protocol",
];
const PASS_UPGRADED = [
  "sec-websocket-accept",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
];

/** The server behind a page, and the login Termix has there. */
export interface PageUpstream {
  /** Its address, which may have a path. */
  url: string;
  headers: OutgoingHttpHeaders;
  ignoreCert?: boolean;
  /** Makes the connection, when the address above is not where to dial. */
  agent?: http.Agent;
}

/** One request of a page, let in and not sent on yet. */
export interface PageRequest<T> {
  ticket: PageTicket<T>;
  req: Request;
  res: Response;
  /** On the server, with its query. */
  path: string;
  search: string;
  /** again: the last answer could not be reached, so look once more. */
  upstream: (again?: boolean) => Promise<PageUpstream>;
}

/** Passes on a whole site, where any path may be asked for. See site.ts. */
export interface PageSite<T> {
  handle: (request: PageRequest<T>) => Promise<void>;
  refuse: (req: Request, res: Response, status: number) => void;
  /** Headers for a socket the site opens. */
  socketHeaders: (
    ticket: PageTicket<T>,
    request: IncomingMessage,
    path: string,
  ) => OutgoingHttpHeaders;
}

interface PageProxyBase<T> {
  tickets: PageTickets<T>;
  /** Checked on every request, so a permission taken away counts at once. */
  mayOpen: (ticket: PageTicket<T>) => Promise<boolean>;
  upstream: (ticket: PageTicket<T>, again?: boolean) => Promise<PageUpstream>;
  /** Set for a whole site. The options for picking requests then don't apply. */
  site?: PageSite<T>;
  onRefused?: (reason: string) => void;
}

export interface HttpProxyOptions<T> extends PageProxyBase<T> {
  allow?: (ticket: PageTicket<T>, method: string, path: string) => boolean;
  /** Files Termix answers itself instead of the server. */
  serve?: (
    ticket: PageTicket<T>,
    path: string,
  ) => { type: string; body: string } | null;
  checkBody?: (
    ticket: PageTicket<T>,
    method: string,
    path: string,
    body: Buffer,
  ) => boolean;
  /** The method the server gets, when it is not the page's. */
  methodFor?: (method: string, path: string) => string;
  /** A Location the server sent, as a path on it. */
  onLocation?: (ticket: PageTicket<T>, path: string) => void;
  /** The server refused its login. The next upstream() signs in again. */
  signInAgain?: () => void;
}

export interface SocketProxyOptions<T> extends PageProxyBase<T> {
  /** The path on the server. A site's page names it instead. */
  path?: string;
  checkFirst?: (ticket: PageTicket<T>, message: string) => boolean;
}

export function upstreamUrl(base: string, path: string, search = ""): URL {
  const url = new URL(base);
  url.pathname = `${url.pathname.replace(/(?<!\/)\/+$/, "")}${path}`;
  url.search = search;
  url.hash = "";
  return url;
}

/** A Location as a path on the server, or null when it leads elsewhere. */
export function locationPath(location: string, base: string): string | null {
  try {
    const root = new URL(base);
    const url = new URL(location, root);
    if (url.origin !== root.origin) return null;
    const prefix = root.pathname.replace(/(?<!\/)\/+$/, "");
    if (!prefix) return url.pathname + url.search;
    if (!url.pathname.startsWith(`${prefix}/`)) return null;
    return url.pathname.slice(prefix.length) + url.search;
  } catch {
    return null;
  }
}

export function openUpstream(
  upstream: PageUpstream,
  method: string,
  url: URL,
  headers: OutgoingHttpHeaders,
  timeoutMs = TIMEOUT_MS,
): http.ClientRequest {
  const request = (url.protocol === "https:" ? https : http).request(url, {
    method,
    headers: { ...headers, ...upstream.headers },
    rejectUnauthorized: !upstream.ignoreCert,
    agent: upstream.agent,
  });
  request.setTimeout(timeoutMs, () => request.destroy(new Error("timed out")));
  return request;
}

export function picked(
  from: IncomingMessage["headers"],
  names: readonly string[],
): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {};
  for (const name of names) {
    if (from[name] !== undefined) headers[name] = from[name];
  }
  return headers;
}

/** The whole body, or null when it is too big or never arrives. */
export function readBody(
  req: Request,
  max = MAX_BODY_BYTES,
): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) resolve(null);
      else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", () => resolve(null));
    req.on("close", () => resolve(null));
  });
}

/** Mount with router.use() on a public path: requests are /<ticket>/<path>. */
export function createPageHttpProxy<T>(options: HttpProxyOptions<T>) {
  return async (req: Request, res: Response): Promise<void> => {
    setPageHeaders(req, res, options.site ? "site" : "page");
    const [, id = "", ...rest] = req.path.split("/");
    const path = `/${rest.join("/")}`;
    const at = req.originalUrl.indexOf("?");
    const search = at < 0 ? "" : req.originalUrl.slice(at);
    const refuse = (status: number, error: string) => {
      if (options.site && !res.headersSent) {
        options.site.refuse(req, res, status);
      } else if (!res.headersSent) res.status(status).json({ error });
      else res.destroy();
    };

    const ticket = options.tickets.use(id);
    if (!ticket || !(await options.mayOpen(ticket))) {
      return refuse(403, "Open this from Termix first");
    }
    if (options.site) {
      return options.site.handle({
        ticket,
        req,
        res,
        path,
        search,
        upstream: (again) => options.upstream(ticket, again),
      });
    }
    const own = options.serve?.(ticket, path);
    if (own && req.method === "GET") {
      res.setHeader("Content-Type", own.type);
      res.send(own.body);
      return;
    }
    if (!options.allow?.(ticket, req.method, path)) {
      return refuse(404, "Not available through Termix");
    }
    const body = await readBody(req);
    if (!body) return refuse(413, "Request too large");
    if (options.checkBody?.(ticket, req.method, path, body) === false) {
      options.onRefused?.("a request named something that was not launched");
      return refuse(403, "Open this from Termix first");
    }

    // The page reads these across origins, since it has one of its own.
    res.setHeader("Access-Control-Expose-Headers", "Location, Link");

    const run = async (retry: boolean): Promise<void> => {
      let upstream: PageUpstream;
      try {
        upstream = await options.upstream(ticket);
      } catch {
        return refuse(502, "The server did not answer");
      }
      const headers = picked(req.headers, PASS_REQUEST);
      if (body.length) headers["content-length"] = body.length;
      const request = openUpstream(
        upstream,
        options.methodFor?.(req.method, path) ?? req.method,
        upstreamUrl(upstream.url, path, search),
        headers,
      );
      request.on("error", () => refuse(502, "The server did not answer"));
      res.on("close", () => request.destroy());
      request.on("response", (answer) => {
        const status = answer.statusCode ?? 502;
        if (status === 401 && retry && req.method === "GET") {
          answer.resume();
          options.signInAgain?.();
          void run(false);
          return;
        }
        if (status >= 300 && status < 400) {
          answer.resume();
          return refuse(502, "The server sent the page elsewhere");
        }
        res.status(status);
        const passed = picked(answer.headers, PASS_RESPONSE);
        for (const [name, value] of Object.entries(passed)) {
          res.setHeader(name, value as string);
        }
        const location = answer.headers.location
          ? locationPath(answer.headers.location, upstream.url)
          : null;
        if (location) {
          options.onLocation?.(ticket, location);
          // Relative to the page, so it works under any base path.
          res.setHeader("Location", location.replace(/^\/+/, ""));
        }
        answer.on("error", () => res.destroy());
        answer.pipe(res);
      });
      request.end(body.length ? body : undefined);
    };
    await run(true);
  };
}

/**
 * The first whole message in what a browser sent, null while it is not all
 * there, or false when it is not one plain text message.
 */
export function firstMessage(buffer: Buffer): string | null | false {
  if (buffer.length < 2) return null;
  const finished = (buffer[0] & 0xf0) === 0x80;
  const text = (buffer[0] & 0x0f) === 1;
  const masked = (buffer[1] & 0x80) !== 0;
  if (!finished || !text || !masked) return false;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    return false;
  }
  if (length > MAX_FIRST_FRAME) return false;
  if (buffer.length < offset + 4 + length) return null;
  const mask = buffer.subarray(offset, offset + 4);
  const payload = Buffer.from(
    buffer.subarray(offset + 4, offset + 4 + length),
  ).map((byte, i) => byte ^ mask[i % 4]);
  return Buffer.from(payload).toString("utf8");
}

function refuseSocket(socket: Duplex, status: string): void {
  if (socket.destroyed) return;
  socket.end(
    `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

function queryOf(url: string | undefined): URLSearchParams {
  try {
    return new URL(url ?? "/", "http://termix.local").searchParams;
  } catch {
    return new URLSearchParams();
  }
}

/** A path on the server a page asked for, or null when it is not only that. */
export function sitePath(value: string | null): [string, string] | null {
  if (!value || !/^\/[^\s\\]*$/.test(value)) return null;
  const at = value.indexOf("?");
  return at < 0 ? [value, ""] : [value.slice(0, at), value.slice(at)];
}

/**
 * For a public ctx.ws.upgrade(). The ticket is in the query, and so is the
 * path when a site's page opens it.
 */
export function createPageSocketProxy<T>(options: SocketProxyOptions<T>) {
  const connect = async (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> => {
    const query = queryOf(request.url);
    const ticket = options.tickets.use(query.get("ticket") ?? "");
    if (!ticket || !(await options.mayOpen(ticket))) {
      return refuseSocket(socket, "403 Forbidden");
    }
    const target: [string, string] | null = options.site
      ? sitePath(query.get("path"))
      : [options.path ?? "/", ""];
    if (!target) return refuseSocket(socket, "400 Bad Request");
    const { checkFirst } = options;
    if (!options.site && !checkFirst) {
      return refuseSocket(socket, "403 Forbidden");
    }
    const upstream = await options.upstream(ticket);
    // Extensions are left out, so the first message can be read.
    const outgoing = openUpstream(
      upstream,
      "GET",
      upstreamUrl(upstream.url, ...target),
      {
        ...picked(request.headers, PASS_UPGRADE),
        ...options.site?.socketHeaders(ticket, request, target[0]),
        ...(options.site ? { origin: new URL(upstream.url).origin } : {}),
        connection: "Upgrade",
        upgrade: "websocket",
      },
    );
    socket.on("error", () => outgoing.destroy());
    socket.on("close", () => outgoing.destroy());
    outgoing.on("error", () => refuseSocket(socket, "502 Bad Gateway"));
    outgoing.on("response", (answer) => {
      answer.resume();
      refuseSocket(socket, "502 Bad Gateway");
    });
    outgoing.on("upgrade", (answer, remote, remoteHead) => {
      const close = () => {
        remote.destroy();
        socket.destroy();
      };
      const hold = options.tickets.hold(ticket.id, close);
      remote.on("error", close);
      remote.on("close", close);
      socket.on("close", () => {
        hold?.release();
        remote.destroy();
      });
      if (!hold || socket.destroyed) return close();
      remote.setTimeout(0);

      const lines = [
        "HTTP/1.1 101 Switching Protocols",
        "Connection: Upgrade",
        "Upgrade: websocket",
        ...Object.entries(picked(answer.headers, PASS_UPGRADED)).map(
          ([name, value]) => `${name}: ${String(value)}`,
        ),
      ];
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (remoteHead.length) socket.write(remoteHead);
      remote.pipe(socket);
      socket.on("data", () => hold.active());

      if (!checkFirst) {
        if (head.length) remote.write(head);
        socket.pipe(remote);
        return;
      }
      let pending = Buffer.from(head);
      const check = () => {
        const message = firstMessage(pending);
        if (message === null && pending.length <= MAX_FIRST_FRAME + 16) return;
        socket.off("data", onData);
        if (!message || !checkFirst(ticket, message)) {
          options.onRefused?.("a socket named something that was not launched");
          return close();
        }
        remote.write(pending);
        socket.pipe(remote);
      };
      const onData = (chunk: Buffer) => {
        pending = Buffer.concat([pending, chunk]);
        check();
      };
      socket.on("data", onData);
      if (pending.length) check();
    });
    outgoing.end();
  };

  return (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    void connect(request, socket, head).catch(() =>
      refuseSocket(socket, "502 Bad Gateway"),
    );
  };
}
