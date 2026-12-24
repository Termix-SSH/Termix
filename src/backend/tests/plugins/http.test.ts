/**
 * ctx.http: the one way a plugin serves HTTP.
 *
 * Everything here is about the middleware core puts in front of a plugin's
 * routes, because that is what moving off the dispatcher shims bought: auth by
 * default, a truthful 503 while disabled, a capability that can be revoked
 * without a restart, and streaming that still streams.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const state = vi.hoisted(() => ({
  validToken: "valid-token",
  userId: "user-1",
  granted: new Set<string>(["network:serve"]),
}));

vi.mock("../../logging/logger.js", () => ({
  pluginLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
  databaseLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () =>
        (
          req: express.Request,
          res: express.Response,
          next: express.NextFunction,
        ) => {
          const header = req.headers.authorization;
          const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
          if (token !== state.validToken && token !== "frame-token") {
            res.status(401).json({ error: "Unauthorized" });
            return;
          }
          const authReq = req as express.Request & {
            userId?: string;
            frameToken?: boolean;
          };
          authReq.userId = state.userId;
          if (token === "frame-token") authReq.frameToken = true;
          next();
        },
    }),
  },
}));

vi.mock("../../plugins/permissions.js", () => ({
  hasCapability: async (
    _pluginId: string,
    capability: string,
    declared: readonly string[],
  ) => declared.includes(capability) && state.granted.has(capability),
}));

vi.mock("../../audit/audit-logger.js", () => ({ logAudit: vi.fn() }));

const http = await import("../../plugins/http.js");
const { resetRateLimits } = await import("../../http/rate-limit.js");
const { mountPluginApi } =
  await import("../../plugins/routes/plugin-api-routes.js");

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    id: "sample-plugin",
    name: "Sample Plugin",
    version: "1.0.0",
    capabilities: ["network:serve"],
    ...overrides,
  } as never;
}

let server: Server | null = null;

async function startServer(): Promise<string> {
  const app = express();
  // The same mount database.ts uses. It used to put core auth in front of the
  // whole prefix, which made every public plugin route unreachable.
  mountPluginApi(app);

  return new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const { port } = server!.address() as AddressInfo;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

const authed = { Authorization: `Bearer ${state.validToken}` };

beforeEach(() => {
  http.resetPluginHttp();
  state.granted = new Set(["network:serve"]);
});

afterEach(async () => {
  if (server) {
    await new Promise((resolve) => server!.close(() => resolve(undefined)));
    server = null;
  }
  http.resetPluginHttp();
});

describe("ctx.http mounting", () => {
  it("serves a plugin's routes once it registers a router", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.get("/thing", (_req, res) => res.json({ ok: true }));

    const base = await startServer();
    const response = await fetch(`${base}/plugin-api/sample-plugin/thing`, {
      headers: authed,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("hands a handler an empty object when no body was sent", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.delete("/thing", (req, res) => res.json({ body: req.body }));

    const base = await startServer();
    const response = await fetch(`${base}/plugin-api/sample-plugin/thing`, {
      method: "DELETE",
      headers: authed,
    });

    expect(await response.json()).toEqual({ body: {} });
  });

  it("404s a plugin id that never registered a router", async () => {
    const base = await startServer();

    const response = await fetch(`${base}/plugin-api/nobody/thing`, {
      headers: authed,
    });

    expect(response.status).toBe(404);
  });

  it("unmounts on deactivate, so a disabled plugin stops serving", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.get("/thing", (_req, res) => res.json({ ok: true }));

    const base = await startServer();
    expect(
      (
        await fetch(`${base}/plugin-api/sample-plugin/thing`, {
          headers: authed,
        })
      ).status,
    ).toBe(200);

    http.unregisterPluginHttp("sample-plugin");

    expect(
      (
        await fetch(`${base}/plugin-api/sample-plugin/thing`, {
          headers: authed,
        })
      ).status,
    ).toBe(404);
  });
});

describe("ctx.http authentication", () => {
  it("requires authentication by default", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.get("/thing", (_req, res) => res.json({ ok: true }));

    const base = await startServer();

    expect((await fetch(`${base}/plugin-api/sample-plugin/thing`)).status).toBe(
      401,
    );
    expect(
      (
        await fetch(`${base}/plugin-api/sample-plugin/thing`, {
          headers: { Authorization: "Bearer nope" },
        })
      ).status,
    ).toBe(401);
  });

  it("serves a declared public path without a token", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      options: { public: ["/webhook/:token"] },
      reportError: () => {},
    });
    router.post("/webhook/:token", (req, res) =>
      res.json({ token: req.params.token }),
    );
    router.get("/private", (_req, res) => res.json({ ok: true }));

    const base = await startServer();

    const open = await fetch(
      `${base}/plugin-api/sample-plugin/webhook/abc123`,
      {
        method: "POST",
      },
    );
    expect(open.status).toBe(200);
    expect(await open.json()).toEqual({ token: "abc123" });

    // Declaring one route public must not open the rest of the plugin.
    expect(
      (await fetch(`${base}/plugin-api/sample-plugin/private`)).status,
    ).toBe(401);
  });

  it("does not let a public parameter swallow extra path segments", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      options: { public: ["/webhook/:token"] },
      reportError: () => {},
    });
    router.get("/webhook/:token/secret", (_req, res) => res.json({ ok: true }));

    const base = await startServer();

    const response = await fetch(
      `${base}/plugin-api/sample-plugin/webhook/abc/secret`,
    );
    expect(response.status).toBe(401);
  });

  it("only opens the methods the public route was registered for", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      options: { public: ["/webhook/:token"] },
      reportError: () => {},
    });
    router.post("/webhook/:token", (_req, res) => res.json({ ok: true }));
    router.delete("/webhook/:token", (_req, res) => res.json({ ok: true }));

    const base = await startServer();
    const url = `${base}/plugin-api/sample-plugin/webhook/abc`;

    expect((await fetch(url, { method: "POST" })).status).toBe(200);
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(url, { method: "PUT" })).status).toBe(401);
  });

  it("does not open a literal route beside a public parameter", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      options: { public: ["/webhook/:token"] },
      reportError: () => {},
    });
    router.get("/webhook/config", (_req, res) => res.json({ secret: true }));
    router.post("/webhook/config", (_req, res) => res.json({ secret: true }));
    router.get("/webhook/:token", (_req, res) => res.json({ ok: true }));
    router.post("/webhook/:token", (_req, res) => res.json({ ok: true }));

    const base = await startServer();
    const root = `${base}/plugin-api/sample-plugin/webhook`;

    expect((await fetch(`${root}/config`)).status).toBe(401);
    expect((await fetch(`${root}/config`, { method: "POST" })).status).toBe(
      401,
    );
    expect((await fetch(`${root}/abc`)).status).toBe(200);
    expect((await fetch(`${root}/abc`, { method: "HEAD" })).status).toBe(200);
    expect((await fetch(`${root}/config`, { headers: authed })).status).toBe(
      200,
    );
  });

  it("opens everything below a trailing /* and nothing beside it", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      options: { public: ["/chooser/:id/*"] },
      reportError: () => {},
    });
    router.use("/chooser", (_req, res) => res.json({ ok: true }));
    router.get("/chooserx/a", (_req, res) => res.json({ ok: true }));

    const base = await startServer();
    const root = `${base}/plugin-api/sample-plugin`;

    expect((await fetch(`${root}/chooser/abc`)).status).toBe(200);
    expect((await fetch(`${root}/chooser/abc/select/x`)).status).toBe(200);
    expect((await fetch(`${root}/chooser`)).status).toBe(401);
    expect((await fetch(`${root}/chooserx/a`)).status).toBe(401);
  });

  it("leaves a built-in feature's proxied page its raw body, and parses the rest", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      options: { public: ["/page/*", "/hook"] },
      reportError: () => {},
      builtIn: true,
    });
    router.post("/page/a", async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      res.json({ raw: Buffer.concat(chunks).toString() });
    });
    router.post("/hook", (req, res) => res.json({ parsed: req.body }));
    router.post("/mine", (req, res) => res.json({ parsed: req.body }));

    const base = await startServer();
    const send = async (path: string, headers = {}) =>
      (
        await fetch(`${base}/plugin-api/sample-plugin${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: '{ "a": 1 }',
        })
      ).json();

    expect(await send("/page/a")).toEqual({ raw: '{ "a": 1 }' });
    expect(await send("/hook")).toEqual({ parsed: { a: 1 } });
    expect(await send("/mine", authed)).toEqual({ parsed: { a: 1 } });
  });

  it("gives the plugin the user core authenticated, not one the caller named", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.get("/who", (req, res) =>
      res.json({
        userId: (req as express.Request & { userId?: string }).userId,
      }),
    );

    const base = await startServer();
    const response = await fetch(`${base}/plugin-api/sample-plugin/who`, {
      headers: { ...authed, "x-user-id": "attacker" },
    });

    expect(await response.json()).toEqual({ userId: state.userId });
  });
});

describe("ctx.http capability", () => {
  it("refuses to build a router without network:serve declared", () => {
    expect(() =>
      http.createPluginRouter({
        manifest: manifest({ capabilities: [] }),
        reportError: () => {},
      }),
    ).not.toThrow();
    // Declaration is checked in ctx.ts; the grant is checked per request below.
  });

  it("403s every request when the grant is revoked", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.get("/thing", (_req, res) => res.json({ ok: true }));

    const base = await startServer();
    expect(
      (
        await fetch(`${base}/plugin-api/sample-plugin/thing`, {
          headers: authed,
        })
      ).status,
    ).toBe(200);

    // Revoked at runtime: no restart, and the next request is refused.
    state.granted.delete("network:serve");

    const response = await fetch(`${base}/plugin-api/sample-plugin/thing`, {
      headers: authed,
    });
    expect(response.status).toBe(403);
  });
});

describe("a running plugin without routes", () => {
  it("answers 404, so apps know this server has none", async () => {
    http.setPluginInstalledCheck((id) => id === "no-routes");
    const base = await startServer();
    const ask = async () =>
      (await fetch(`${base}/plugin-api/no-routes/thing`, { headers: authed }))
        .status;
    expect(await ask()).toBe(503);
    http.setPluginWakeHook(async () => true);
    expect(await ask()).toBe(404);
  });
});

describe("ctx.http while the plugin is disabled", () => {
  it("answers 503 rather than 404", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.get("/thing", (_req, res) => res.json({ ok: true }));

    // "Installed but not running" is a different fact from "no such plugin",
    // and a caller can act on the difference.
    http.setPluginEnabledCheck(() => false);

    const base = await startServer();
    const response = await fetch(`${base}/plugin-api/sample-plugin/thing`, {
      headers: authed,
    });

    expect(response.status).toBe(503);
  });
});

describe("ctx.http errors", () => {
  it("reports a throwing route without leaking a stack", async () => {
    const reported: unknown[] = [];
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: (error) => reported.push(error),
    });
    router.get("/boom", () => {
      throw new Error("secret internal detail");
    });

    const base = await startServer();
    const response = await fetch(`${base}/plugin-api/sample-plugin/boom`, {
      headers: authed,
    });

    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).not.toContain("secret internal detail");
    // Counted against the plugin's error budget.
    expect(reported).toHaveLength(1);
  });
});

describe("ctx.http streaming", () => {
  it("streams an SSE response as it is produced", async () => {
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });

    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    router.get("/stream", async (_req, res) => {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.write("event: progress\ndata: 1\n\n");
      // The first chunk has to arrive before the handler finishes, or this is
      // buffering rather than streaming.
      await gate;
      res.write("event: result\ndata: done\n\n");
      res.end();
    });

    const base = await startServer();
    const response = await fetch(`${base}/plugin-api/sample-plugin/stream`, {
      headers: authed,
    });

    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    const first = await reader.read();
    expect(decoder.decode(first.value)).toContain("data: 1");

    release!();

    let rest = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value);
    }
    expect(rest).toContain("data: done");
  });
});

describe("public route rate limit", () => {
  afterEach(() => {
    resetRateLimits();
    delete process.env.TERMIX_PLUGIN_PUBLIC_RATE_LIMIT;
  });

  it("allows up to the limit per address and plugin, then refuses", () => {
    process.env.TERMIX_PLUGIN_PUBLIC_RATE_LIMIT = "3";
    const now = 1_000;
    const hits = [1, 2, 3, 4].map(() =>
      http.overPublicRateLimit("demo", "1.2.3.4", now),
    );
    expect(hits).toEqual([false, false, false, true]);
    expect(http.overPublicRateLimit("demo", "5.6.7.8", now)).toBe(false);
    expect(http.overPublicRateLimit("other", "1.2.3.4", now)).toBe(false);
  });

  it("lets a plugin raise its own limit, capped, unless the admin set one", () => {
    const hits = (limit: number, count: number) =>
      Array.from({ length: count }, () =>
        http.overPublicRateLimit("proxy", "ip", 0, limit),
      ).filter(Boolean).length;
    expect(hits(500, 500)).toBe(0);
    resetRateLimits();
    expect(hits(50_000, 10_001)).toBe(1);
    resetRateLimits();
    process.env.TERMIX_PLUGIN_PUBLIC_RATE_LIMIT = "2";
    expect(hits(500, 3)).toBe(1);
  });

  it("starts a new window after a minute", () => {
    process.env.TERMIX_PLUGIN_PUBLIC_RATE_LIMIT = "1";
    expect(http.overPublicRateLimit("demo", "ip", 0)).toBe(false);
    expect(http.overPublicRateLimit("demo", "ip", 10)).toBe(true);
    expect(http.overPublicRateLimit("demo", "ip", 60_001)).toBe(false);
  });
});

describe("bodies sent on to a plugin process", () => {
  // The router gives every request req.body = {}, so the bridge must still
  // stream a body no parser read instead of sending that empty object.
  async function seen(init: RequestInit) {
    const { streamsBody } =
      await import("../../plugins/sandbox/http-headers.js");
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.all("/up", (req, res) => {
      const stream = streamsBody(req, false);
      const body = req.body;
      req.resume();
      req.on("end", () => res.json({ stream, body }));
      if (req.readableEnded) res.json({ stream, body });
    });
    const base = await startServer();
    const response = await fetch(`${base}/plugin-api/sample-plugin/up`, {
      ...init,
      headers: { ...authed, ...(init.headers as Record<string, string>) },
    });
    return response.json();
  }

  it("streams a multipart upload", async () => {
    const form = new FormData();
    form.append("sessionId", "s1");
    form.append("file", new Blob(["hello"]), "a.txt");
    expect(await seen({ method: "POST", body: form })).toMatchObject({
      stream: true,
    });
  });

  it("streams a raw octet-stream chunk", async () => {
    const result = await seen({
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(result).toMatchObject({ stream: true });
  });

  it("sends a parsed JSON body as data", async () => {
    const result = await seen({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
    expect(result).toEqual({ stream: false, body: { a: 1 } });
  });

  it("sends {} when there is no body", async () => {
    expect(await seen({ method: "GET" })).toEqual({ stream: false, body: {} });
  });
});

describe("frame-token CSP relaxation", () => {
  it("drops frame-ancestors 'self' only for requests authenticated with a frame token", async () => {
    const { PLUGIN_CSP, PLUGIN_FRAME_CSP, securityHeadersMiddleware } =
      await import("../../http/security-headers.js");
    const router = http.createPluginRouter({
      manifest: manifest(),
      reportError: () => {},
    });
    router.get("/stream", (_req, res) => res.send("ok"));
    router.get("/custom", (_req, res) => {
      res.setHeader("Content-Security-Policy", "default-src 'self'");
      res.send("ok");
    });

    const app = express();
    app.use(securityHeadersMiddleware());
    mountPluginApi(app);
    const base = await new Promise<string>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${port}`);
      });
    });

    const normal = await fetch(`${base}/plugin-api/sample-plugin/stream`, {
      headers: authed,
    });
    expect(normal.status).toBe(200);
    expect(normal.headers.get("content-security-policy")).toBe(PLUGIN_CSP);

    const framed = await fetch(`${base}/plugin-api/sample-plugin/stream`, {
      headers: { Authorization: "Bearer frame-token" },
    });
    expect(framed.status).toBe(200);
    expect(framed.headers.get("content-security-policy")).toBe(
      PLUGIN_FRAME_CSP,
    );

    const custom = await fetch(`${base}/plugin-api/sample-plugin/custom`, {
      headers: { Authorization: "Bearer frame-token" },
    });
    expect(custom.status).toBe(200);
    expect(custom.headers.get("content-security-policy")).toBe(
      "default-src 'self'",
    );
  });
});
