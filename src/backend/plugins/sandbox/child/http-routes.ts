/** The plugin's own Express router, fed with the requests core forwards. */
import type { Listener } from "../bridge-values.js";
import http from "node:http";
import { PassThrough } from "node:stream";
import type ExpressDefault from "express";
import { type StreamPort } from "../rpc.js";
import { streamRequestBody } from "./request-body.js";
import { type AnyFn, endpoint } from "./process.js";

let router: import("express").Router | null = null;

let syncApp: import("express").Express | null = null;

let app: import("express").Express | null = null;

let expressModule: typeof ExpressDefault | null = null;

const ROUTE_METHODS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "all",
  "use",
  "head",
  "options",
];

export async function loadExpress(): Promise<void> {
  expressModule = (await import("express")).default;
}

/** Core forwards sync requests to this provider. */
export function serveSyncProvider(provider: { handle: AnyFn }): void {
  const express = expressModule!;
  syncApp = express();
  syncApp.disable("x-powered-by");
  syncApp.set("trust proxy", false);
  syncApp.use((req, res, next) => provider.handle(req, res, next));
}

export function makeRouter(options?: unknown): import("express").Router {
  if (router) throw new Error("ctx.http.router() was called twice");
  const express = expressModule!;
  const inner = express.Router();
  router = inner;
  endpoint.notify("http.router", [options ?? {}]);
  for (const method of ROUTE_METHODS) {
    const original = (inner as unknown as Record<string, AnyFn>)[method].bind(
      inner,
    );
    (inner as unknown as Record<string, AnyFn>)[method] = (
      ...args: unknown[]
    ) => {
      const first = args[0];
      const hasPath = typeof first === "string" || Array.isArray(first);
      if (first instanceof RegExp) {
        throw new Error("Sandboxed plugins register routes with string paths");
      }
      endpoint.notify("http.route", [method, hasPath ? first : undefined]);
      return original(...args);
    };
  }
  // router.route(path).get(...).post(...): each method is its own route in
  // core, so the route list and public path checks see the real methods.
  const originalRoute = inner.route.bind(inner);
  inner.route = ((routePath: string) => {
    const route = originalRoute(routePath) as unknown as Record<string, AnyFn>;
    for (const method of ROUTE_METHODS) {
      if (method === "use" || typeof route[method] !== "function") continue;
      const original = route[method].bind(route);
      route[method] = (...handlers: unknown[]) => {
        endpoint.notify("http.route", [method, routePath]);
        original(...handlers);
        return route;
      };
    }
    return route;
  }) as unknown as typeof inner.route;
  app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false);
  app.use(inner);
  return inner;
}

export function rbacMiddleware(permission: string): Listener {
  return (
    _req: unknown,
    res: { status(c: number): { json(b: unknown): void } },
    next: AnyFn,
  ) => {
    endpoint
      .call("rbac.check", [permission])
      .then((outcome) => {
        const result = outcome as {
          next?: boolean;
          status?: number;
          body?: unknown;
        };
        if (result.next) next();
        else res.status(result.status ?? 403).json(result.body);
      })
      .catch((error) => next(error));
  };
}

interface RequestMeta {
  method: string;
  url: string;
  originalUrl: string;
  headers: Record<string, string>;
  body: unknown;
  ip: string;
  userId: string;
  apiKeyId?: string;
  apiKeyScopes?: string[] | null;
  baseUrl: string;
  /** "provider" for a request core forwards to the sync provider. */
  target?: "app" | "provider";
}

/** The request's cookies, as cookie-parser would give them. */
function parseCookies(header: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof header !== "string") return out;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at <= 0) continue;
    const name = part.slice(0, at).trim();
    let value = part.slice(at + 1).trim();
    if (value.startsWith('"') && value.endsWith('"'))
      value = value.slice(1, -1);
    try {
      value = decodeURIComponent(value);
    } catch {
      // keep it as sent
    }
    if (!(name in out)) out[name] = value;
  }
  return out;
}

endpoint.handle("http.dispatch", ([metaArg, portArg, bodyArg]) => {
  const meta = metaArg as RequestMeta;
  const port = portArg as StreamPort;
  const bodyPort = bodyArg as StreamPort | undefined;
  const handler = meta.target === "provider" ? syncApp : app;
  if (!handler) return { next: true };
  return new Promise((resolve, reject) => {
    const socket = new PassThrough() as PassThrough & {
      remoteAddress?: string;
    };
    socket.remoteAddress = meta.ip;
    const req = new http.IncomingMessage(
      socket as never,
    ) as http.IncomingMessage & Record<string, unknown>;
    req.method = meta.method;
    req.url = meta.url;
    req.headers = meta.headers;
    req.userId = meta.userId || undefined;
    if (meta.apiKeyId) {
      req.apiKeyId = meta.apiKeyId;
      req.apiKeyScopes = meta.apiKeyScopes ?? null;
    }
    req.cookies = parseCookies(meta.headers?.cookie);
    req.termixBaseUrl = meta.baseUrl;
    if (bodyPort) {
      streamRequestBody(req, bodyPort);
    } else {
      req.body = meta.body;
      req.push(null);
      req.complete = true;
    }

    const res = new http.ServerResponse(req) as unknown as http.ServerResponse &
      Record<string, unknown>;
    let headSent = false;
    const sendHead = () => {
      if (headSent) return;
      headSent = true;
      port.write({ h: { status: res.statusCode, headers: res.getHeaders() } });
      res._header = "sandbox";
    };
    res.writeHead = ((status: number, ...rest: unknown[]) => {
      res.statusCode = status;
      const headers = rest.find((r) => r && typeof r === "object") as
        Record<string, unknown> | undefined;
      for (const [key, value] of Object.entries(headers ?? {}))
        res.setHeader(key, value as string);
      sendHead();
      return res;
    }) as never;
    res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
      sendHead();
      const buffer =
        typeof chunk === "string"
          ? Buffer.from(
              chunk,
              (typeof encoding === "string"
                ? encoding
                : "utf8") as BufferEncoding,
            )
          : Buffer.from(chunk as Uint8Array);
      const ok = port.write(buffer);
      const done = typeof encoding === "function" ? encoding : cb;
      if (typeof done === "function") (done as AnyFn)();
      return ok;
    }) as never;
    res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
      if (
        chunk !== undefined &&
        chunk !== null &&
        typeof chunk !== "function"
      ) {
        (res.write as AnyFn)(chunk, encoding);
      }
      sendHead();
      port.end();
      res.finished = true;
      const done = [chunk, encoding, cb].find((x) => typeof x === "function");
      if (done) (done as AnyFn)();
      res.emit("finish");
      resolve({ handled: true });
      return res;
    }) as never;
    res.termixHandOff = () => {
      if (res.finished) return;
      port.end();
      res.finished = true;
      res.emit("finish");
      resolve({ handled: true });
    };
    port.on("drain", () => res.emit("drain"));
    port.once("close", () => {
      resolve({ handled: true });
      res.emit("close");
      // The client went away, as a real request would say.
      if (!req.destroyed) req.destroy();
    });

    void Promise.resolve(
      handler(req as never, res as never, (error?: unknown) => {
        if (error) reject(error);
        else resolve({ next: true });
      }),
    ).catch(reject);
  });
});
