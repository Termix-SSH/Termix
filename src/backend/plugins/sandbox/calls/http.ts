import type { NextFunction, Request, Response } from "express";
import { getActor } from "../../actor.js";
import { StreamPort } from "../rpc.js";
import { installSyncBridge } from "../sync-bridge.js";
import {
  type AnyFn,
  type SpecialCtx,
  type NodeReadable,
  pump,
} from "../bridge-values.js";
import {
  isTermixCredential,
  streamsBody,
  safeHeaders,
  pluginCookiePrefix,
  ownCookieHeader,
  ownSetCookies,
  pluginUrl,
  validStatus,
  isSafeHeaderName,
  boxPluginPage,
} from "../http-headers.js";
import { BridgeCore } from "../bridge-core.js";

export function installHttpCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;
  const ctx = bridge.ctx as unknown as SpecialCtx;

  // HTTP. Routes are mirrored onto core's real router so public path checks
  // and the route inventory keep working, then forwarded.
  endpoint.handle("http.router", ([options]) => {
    if (bridge.router) throw new Error("ctx.http.router() was called twice");
    const opts = (options ?? {}) as {
      rawBody?: boolean;
      publicAuthorization?: boolean;
    };
    bridge.routerRaw = !!opts.rawBody;
    bridge.routerPublicAuthorization = opts.publicAuthorization === true;
    bridge.router = ctx.http.router(options);
    // Remember where the plugin's router sits, so a request under a
    // router.use("/path", ...) mount still reaches the plugin with that path.
    bridge.router.use((req: Request, _res: Response, next: NextFunction) => {
      const marked = req as Request & { termixPluginBase?: string };
      if (marked.termixPluginBase === undefined) {
        marked.termixPluginBase = req.baseUrl;
      }
      next();
    });
    return true;
  });
  endpoint.handle("http.route", ([kind, routePath]) => {
    if (!bridge.router) throw new Error("ctx.http.router() was not called");
    const method = String(kind);
    if (!ROUTE_METHODS.has(method)) {
      throw new Error(`Unsupported route method ${method}`);
    }
    if (
      routePath !== undefined &&
      typeof routePath !== "string" &&
      !Array.isArray(routePath)
    ) {
      throw new Error("Route paths must be strings");
    }
    const forward = (req: Request, res: Response, next: NextFunction) =>
      void dispatchHttp(bridge, req, res, next);
    const target = bridge.router as unknown as Record<string, AnyFn>;
    if (routePath === undefined) target[method].call(bridge.router, forward);
    else target[method].call(bridge.router, routePath, forward);
    return true;
  });

  endpoint.handle("rbac.check", async ([permission]) => {
    // The real middleware, run against the actor core resolved from the
    // token. Throws here when the plugin did not declare the permission.
    const middleware = ctx.rbac.require(String(permission));
    const userId = getActor();
    return await new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(body: unknown) {
          resolve({ status: this.statusCode, body });
        },
      };
      middleware({ userId } as never, res as never, (error?: unknown) =>
        error ? reject(error) : resolve({ next: true }),
      );
    });
  });

  if (bridge.manifest.capabilities.includes("sync:provide")) {
    installSyncBridge({
      endpoint,
      host: () =>
        (
          bridge.ctx as {
            sync: {
              host: import("@termix-ssh/plugin-sdk/backend").PluginSyncHost;
            };
          }
        ).sync.host,
      live: (token) => (token ? bridge.liveRequests.get(token) : undefined),
      provide: (handle) =>
        bridge.callCtx("sync.provide", { handle }) as () => void, // plugin-id-ok: ctx.sync is a core namespace
      dispatch: (req, res, next) =>
        void dispatchHttp(bridge, req, res, next, "provider"),
      cookiePrefix: pluginCookiePrefix(bridge.pluginId),
    });
  }
}

export async function dispatchHttp(
  bridge: BridgeCore,
  req: Request,
  res: Response,
  next: NextFunction,
  target: "app" | "provider" = "app",
): Promise<void> {
  if (bridge.closed) {
    res.status(503).json({ error: "This feature is not available" });
    return;
  }
  bridge.touch("request");
  const endpoint = bridge.endpoint;
  const cookiePrefix = pluginCookiePrefix(bridge.pluginId);
  const token = bridge.mintForCurrentActor();
  const live = { req, res, handedOff: false };
  bridge.liveRequests.set(token, live);
  const port = endpoint.openStream();
  let headSent = false;
  port.on(
    "data",
    (
      chunk:
        | Uint8Array
        | { h: { status: number; headers: Record<string, unknown> } },
    ) => {
      if (live.handedOff) return;
      if (!(chunk instanceof Uint8Array) && "h" in chunk) {
        if (res.headersSent) return;
        res.status(validStatus(chunk.h.status));
        for (const [key, value] of Object.entries(chunk.h.headers ?? {})) {
          if (key.toLowerCase() === "set-cookie") {
            const own = ownSetCookies(value, cookiePrefix);
            if (own.length) res.append("Set-Cookie", own);
            continue;
          }
          if (value === undefined || !isSafeHeaderName(key)) continue;
          res.setHeader(key, value as string);
        }
        boxPluginPage(res);
        headSent = true;
        return;
      }
      if (!res.headersSent && !headSent) boxPluginPage(res);
      if (!res.write(chunk as Uint8Array)) {
        port.pause();
        res.once("drain", () => port.resume());
      }
    },
  );
  const ended = new Promise<void>((resolve) => {
    port.on("end", resolve);
    port.on("close", resolve);
  });
  // A client that leaves early is told to the plugin, so its request closes.
  res.on("close", () =>
    res.writableFinished
      ? port.destroy()
      : port.destroy(new Error("The client went away")),
  );

  // A body core did not parse (multipart, rawBody routes) is streamed.
  let bodyPort: StreamPort | undefined;
  const parsed = !streamsBody(req, bridge.routerRaw);
  if (!parsed) {
    bodyPort = endpoint.openStream();
    const body = bodyPort;
    pump(req as unknown as NodeReadable, body);
    req.on("end", () => body.end());
    req.on("error", () => body.destroy());
  }

  try {
    const outcome = (await endpoint.callWithToken(token, "http.dispatch", [
      {
        method: req.method,
        url: pluginUrl(req),
        originalUrl: req.originalUrl,
        headers: requestHeaders(bridge, req, cookiePrefix),
        body: parsed ? req.body : undefined,
        ip: req.ip,
        userId: (req as Request & { userId?: string }).userId ?? "",
        apiKeyId: (req as Request & { apiKeyId?: string }).apiKeyId,
        apiKeyScopes: (req as Request & { apiKeyScopes?: string[] | null })
          .apiKeyScopes,
        baseUrl: safeBaseUrl(bridge, req),
        target,
      },
      port,
      bodyPort,
    ])) as { next?: boolean };
    if (outcome?.next) {
      port.destroy();
      next();
      return;
    }
    await ended;
    // completeRedirectLogin already answered on the live response.
    if (live.handedOff || res.destroyed || res.writableEnded) return;
    if (!headSent && !res.headersSent) res.status(204);
    res.end();
  } catch (error) {
    port.destroy();
    bodyPort?.destroy();
    if (res.destroyed) return;
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
    } else next(error);
  } finally {
    if (bodyPort && !bodyPort.destroyed) bodyPort.destroy();
    bridge.liveRequests.delete(token);
    bridge.releaseLater(token);
  }
}

export function requestHeaders(
  bridge: BridgeCore,
  req: Request,
  cookiePrefix: string,
): Record<string, unknown> {
  const headers = safeHeaders(req.headers as Record<string, unknown>);
  // A protocol with its own bearer token (SCIM) gets it on public routes
  // only, and never a Termix session or API key.
  const authorization = req.headers.authorization;
  if (
    bridge.routerPublicAuthorization &&
    (req as Request & { termixPublicRoute?: boolean }).termixPublicRoute &&
    typeof authorization === "string" &&
    !isTermixCredential(authorization)
  ) {
    headers.authorization = authorization;
  }
  // The sync provider keeps signed in accounts for the account switcher,
  // so it gets the session cookie too. It can issue sessions anyway.
  const own = [
    ownCookieHeader(req.headers.cookie, cookiePrefix),
    bridge.manifest.capabilities.includes("sync:provide")
      ? ownCookieHeader(req.headers.cookie, "jwt=")
      : undefined,
  ]
    .filter(Boolean)
    .join("; ");
  if (own) headers.cookie = own;
  return headers;
}

export function safeBaseUrl(bridge: BridgeCore, req: Request): string {
  try {
    return (
      bridge.ctx as { http: { baseUrl: (r: unknown) => string } }
    ).http.baseUrl(req);
  } catch {
    return "";
  }
}

const ROUTE_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "all",
  "use",
  "head",
  "options",
]);
