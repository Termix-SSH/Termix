/**
 * The bridge's own handlers: routes, permission checks, the database guard,
 * SSH and SFTP handles, services, audit export and logging. Each one is a
 * place a sandboxed plugin could try to reach past what it was granted.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const granted = vi.hoisted(() => ({ credentials: false }));
vi.mock("../../../plugins/permissions.js", () => ({
  hasCapability: async (_id: string, capability: string) =>
    capability === "credentials:read" ? granted.credentials : true,
}));

const sql = vi.hoisted(() => ({
  run: vi.fn(async () => [{ ok: 1 }]),
  batch: vi.fn(async () => [[{ ok: 1 }]]),
}));
vi.mock("../../../plugins/sandbox/db-exec.js", () => ({
  runPluginSql: sql.run,
  runPluginSqlBatch: sql.batch,
}));

import { EventEmitter } from "events";
import { PassThrough } from "node:stream";
import { runAsActor } from "../../../plugins/actor.js";
import { PluginBridge } from "../../../plugins/sandbox/bridge.js";
import {
  SOCKET_TOKEN_MS,
  SOCKET_TOUCH_INTERVAL_MS,
  socketControl,
} from "../../../plugins/sandbox/calls/sockets.js";
import { dispatchHttp } from "../../../plugins/sandbox/calls/http.js";
import type { Transport, Wire } from "../../../plugins/sandbox/rpc.js";
import { SandboxTokenStore } from "../../../plugins/sandbox/tokens.js";

type AnyFn = (...args: unknown[]) => unknown;
type Reply = Wire & { v?: unknown; e?: { code?: string; message: string } };

function harness() {
  const pluginId = "docker";
  const tokens = new SandboxTokenStore();
  const toHost: Array<(m: Wire) => void> = [];
  const replies: Wire[] = [];
  const transport: Transport = {
    send: (m) => replies.push(m),
    onMessage: (h) => toHost.push(h),
  };
  const routes: Array<[string, unknown]> = [];
  const router = {
    get: (path: unknown) => routes.push(["get", path]),
    post: (path: unknown) => routes.push(["post", path]),
    use: (path: unknown) => routes.push(["use", path]),
  };
  const sshClient = Object.assign(new EventEmitter(), {
    end: vi.fn(),
    exec: vi.fn(),
    sftp: (cb: (err: unknown, s: unknown) => void) =>
      cb(null, {
        end: vi.fn(),
        open: (_path: string, _flags: string, done: AnyFn) =>
          done(null, Buffer.from("handle")),
        read: (
          _handle: Buffer,
          buffer: Buffer,
          offset: number,
          _length: number,
          position: number,
          done: AnyFn,
        ) => {
          if (position === 1024) {
            done(Object.assign(new Error("Permission denied"), { code: 3 }));
            return;
          }
          buffer.write("ok", offset);
          done(null, 2, buffer);
        },
        write: (
          _handle: Buffer,
          _buffer: Buffer,
          _offset: number,
          length: number,
          _position: number,
          done: AnyFn,
        ) => done(null, length),
        stat: (_p: string, done: (e: unknown, v: unknown) => void) =>
          done(null, {
            size: 5,
            mode: 33188,
            mtime: 1,
            atime: 1,
            uid: 0,
            gid: 0,
            isDirectory: () => false,
            isFile: () => true,
            isSymbolicLink: () => false,
          }),
      }),
  });
  const service = {
    list: vi.fn(async (...args: unknown[]) => ["listed", ...args]),
    asUser: vi.fn((userId: string) => ({ who: () => userId })),
  };
  async function* batches() {
    yield [{ id: 1 }];
    yield [{ id: 2 }];
  }
  const logs: string[] = [];
  const ctx = {
    pluginId,
    http: { router: vi.fn(() => router) },
    ws: { route: vi.fn(), upgrade: vi.fn() },
    rbac: {
      require: (permission: string) => {
        if (permission === "undeclared") throw new Error("not declared");
        return (
          req: { userId?: string },
          res: { status: (c: number) => { json: (b: unknown) => void } },
          next: () => void,
        ) =>
          req.userId === "alice"
            ? next()
            : res.status(403).json({ error: "no" });
      },
    },
    db: {
      define: vi.fn(async () => ({ fake: "table" })),
      client: vi.fn(async () => ({})),
      refs: vi.fn(async () => ({})),
    },
    ssh: {
      connect: vi.fn(async () => ({
        client: sshClient,
        host: { id: 1, ip: "10.0.0.1", password: "hunter2" },
        dispose: vi.fn(),
      })),
      withConnection: vi.fn(
        async (_h: unknown, _o: unknown, fn: (c: unknown) => unknown) =>
          fn(sshClient),
      ),
    },
    services: { get: vi.fn(() => service) },
    operations: {
      approvals: {
        provide: vi.fn(),
        decide: vi.fn(async () => ({ runId: "r", status: "success" })),
      },
    },
    audit: { exportBatches: vi.fn(() => batches()) },
    log: {
      info: (m: string) => logs.push(`info ${m}`),
      error: (m: string) => logs.push(`error ${m}`),
    },
    fetch: vi.fn(async () => new Response("pong", { status: 201 })),
    process: {
      run: vi.fn(async () => ({
        pid: 42,
        onStdout: vi.fn(),
        onStderr: vi.fn(),
        kill: vi.fn(),
        exited: Promise.resolve({ code: 0, signal: null }),
      })),
    },
    auth: {
      registerSshAuthProvider: vi.fn(),
      registerLoginMethod: vi.fn(),
      registerKeyboardInteractiveHandler: vi.fn(),
      completeRedirectLogin: vi.fn(
        async (_id: string, _req: unknown, res: { redirect: AnyFn }) =>
          res.redirect("/done"),
      ),
    },
  };
  const touches: string[] = [];
  const bridge = new PluginBridge(transport, {
    manifest: { id: pluginId, capabilities: [], sandbox: {} } as never,
    ctx: ctx as never,
    tokens,
    dialect: "sqlite",
    touch: (reason) => touches.push(reason),
  });
  let id = 0;
  const send = async (
    m: string,
    a: unknown[] = [],
    k?: string,
    kind: "call" | "fn" = "call",
  ) => {
    const message = (
      kind === "fn"
        ? { t: "fn", id: ++id, f: m, a, k }
        : { t: "call", id: ++id, m, a, k }
    ) as Wire;
    toHost.forEach((h) => h(message));
    for (let i = 0; i < 20; i++) {
      const reply = replies.find(
        (r) =>
          (r.t === "ok" || r.t === "err") &&
          r.id === (message as { id: number }).id,
      );
      if (reply) return reply as Reply;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`no reply to ${m}`);
  };
  const token = (userId = "alice") =>
    tokens.mint({ pluginId, userId, kind: "request" });
  return {
    bridge,
    send,
    token,
    tokens,
    touches,
    replies,
    deliver: (m: Wire) => toHost.forEach((h) => h(m)),
    ctx,
    routes,
    sshClient,
    service,
    logs,
  };
}

beforeEach(() => {
  granted.credentials = false;
  sql.run.mockClear();
  sql.batch.mockClear();
});

describe("http routes", () => {
  it("builds the router once and mirrors routes onto it", async () => {
    const h = harness();
    expect(await h.send("http.route", ["get", "/x"])).toMatchObject({
      t: "err",
      e: { message: "ctx.http.router() was not called" },
    });
    expect(await h.send("http.router", [{ rawBody: true }])).toMatchObject({
      t: "ok",
      v: true,
    });
    expect(await h.send("http.router", [{}])).toMatchObject({ t: "err" });
    expect(await h.send("http.route", ["get", "/items"])).toMatchObject({
      t: "ok",
    });
    expect(await h.send("http.route", ["use"])).toMatchObject({ t: "ok" });
    expect(h.routes).toEqual([
      // Core's own marker for where the plugin's router sits.
      ["use", expect.any(Function)],
      ["get", "/items"],
      ["use", expect.any(Function)],
    ]);
  });

  it("refuses unknown methods and odd paths", async () => {
    const h = harness();
    await h.send("http.router", [{}]);
    expect(await h.send("http.route", ["constructor", "/x"])).toMatchObject({
      t: "err",
      e: { message: "Unsupported route method constructor" },
    });
    expect(await h.send("http.route", ["get", { bad: 1 }])).toMatchObject({
      t: "err",
      e: { message: "Route paths must be strings" },
    });
  });
});

describe("rbac checks", () => {
  it("runs core's real middleware as the token's user", async () => {
    const h = harness();
    expect(
      await h.send("rbac.check", ["view"], h.token("alice")),
    ).toMatchObject({ t: "ok", v: { next: true } });
    expect(await h.send("rbac.check", ["view"], h.token("bob"))).toMatchObject({
      t: "ok",
      v: { status: 403, body: { error: "no" } },
    });
    expect(await h.send("rbac.check", ["undeclared"], h.token())).toMatchObject(
      { t: "err" },
    );
  });
});

describe("sockets", () => {
  it("registers socket and upgrade routes with core", async () => {
    const h = harness();
    await h.send("ws.route", ["/live", { auth: true }]);
    await h.send("ws.upgrade", ["/raw", {}]);
    expect(h.ctx.ws.route).toHaveBeenCalledWith("/live", expect.any(Function), {
      auth: true,
    });
    expect(h.ctx.ws.upgrade).toHaveBeenCalledWith(
      "/raw",
      expect.any(Function),
      {},
    );
  });

  it("tracks open client sockets across ws.route and ws.upgrade and resets on close", async () => {
    const h = harness();
    await h.send("ws.route", ["/live", {}]);
    await h.send("ws.upgrade", ["/raw", {}]);
    const onWs = h.ctx.ws.route.mock.calls[0][1] as (
      c: unknown,
    ) => Promise<void>;
    const onUpgrade = h.ctx.ws.upgrade.mock.calls[0][1] as (
      req: unknown,
      sock: unknown,
      head: Buffer,
      userId: string,
    ) => void;

    const makeWs = () =>
      Object.assign(new EventEmitter(), {
        OPEN: 1,
        readyState: 1,
        bufferedAmount: 0,
        send: vi.fn(),
        ping: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        close: vi.fn(),
      });

    expect(h.bridge.openClientSocketCount()).toBe(0);

    const ws = makeWs();
    const wsPromise = onWs({
      userId: "alice",
      socket: ws,
      request: { url: "/live", headers: {} },
      clientIp: "127.0.0.1",
      requestOrigin: "http://localhost",
    });
    await Promise.resolve();
    const wsCall = h.replies.find(
      (r) => r.t === "call" && r.m === "ws.open",
    ) as Wire & { id: number };
    h.deliver({ t: "ok", id: wsCall.id, v: true });
    await wsPromise;
    expect(h.bridge.openClientSocketCount()).toBe(1);

    const raw = new PassThrough();
    onUpgrade(
      { method: "GET", url: "/raw", headers: {}, httpVersion: "1.1" },
      raw,
      Buffer.alloc(0),
      "alice",
    );
    const upgradeCall = h.replies.find(
      (r) => r.t === "call" && r.m === "ws.upgrade",
    ) as Wire & { id: number };
    h.deliver({ t: "ok", id: upgradeCall.id, v: true });
    expect(h.bridge.openClientSocketCount()).toBe(2);

    ws.emit("close", 1000, Buffer.from("bye"));
    ws.emit("close", 1000, Buffer.from("bye"));
    expect(h.bridge.openClientSocketCount()).toBe(1);

    const rawClosed = new Promise<void>((r) => raw.once("close", r));
    raw.destroy();
    await rawClosed;
    expect(h.bridge.openClientSocketCount()).toBe(0);

    const raw2 = new PassThrough();
    onUpgrade(
      { method: "GET", url: "/raw", headers: {}, httpVersion: "1.1" },
      raw2,
      Buffer.alloc(0),
      "alice",
    );
    expect(h.bridge.openClientSocketCount()).toBe(1);
    h.bridge.close("stopped");
    expect(h.bridge.openClientSocketCount()).toBe(0);
    const raw2Closed = new Promise<void>((r) => raw2.once("close", r));
    raw2.destroy();
    await raw2Closed;
    expect(h.bridge.openClientSocketCount()).toBe(0);
  });

  it("tells the plugin when an API key opened a socket (#1991)", async () => {
    const h = harness();
    await h.send("ws.route", ["/live", {}]);
    await h.send("ws.upgrade", ["/raw", {}]);
    const onWs = h.ctx.ws.route.mock.calls[0][1] as (
      c: unknown,
    ) => Promise<void>;
    const onUpgrade = h.ctx.ws.upgrade.mock.calls[0][1] as (
      req: unknown,
      sock: unknown,
      head: Buffer,
      userId: string,
    ) => void;
    const ws = Object.assign(new EventEmitter(), {
      OPEN: 1,
      readyState: 1,
      bufferedAmount: 0,
      send: vi.fn(),
      ping: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      close: vi.fn(),
    });
    const wsPromise = onWs({
      userId: "alice",
      socket: ws,
      request: { url: "/live", headers: {} },
      clientIp: "127.0.0.1",
      requestOrigin: "http://localhost",
      apiKeyId: "key-1",
    });
    await Promise.resolve();
    const wsCall = h.replies.find(
      (r) => r.t === "call" && r.m === "ws.open",
    ) as Wire & { id: number; a: unknown[] };
    expect((wsCall.a[1] as { apiKeyId?: string }).apiKeyId).toBe("key-1");
    h.deliver({ t: "ok", id: wsCall.id, v: true });
    await wsPromise;

    const raw = new PassThrough();
    onUpgrade(
      {
        method: "GET",
        url: "/raw",
        headers: {},
        httpVersion: "1.1",
        apiKeyId: "key-2",
      },
      raw,
      Buffer.alloc(0),
      "alice",
    );
    const upgradeCall = h.replies.find(
      (r) => r.t === "call" && r.m === "ws.upgrade",
    ) as Wire & { id: number; a: unknown[] };
    expect((upgradeCall.a[1] as { apiKeyId?: string }).apiKeyId).toBe("key-2");
    h.deliver({ t: "ok", id: upgradeCall.id, v: true });
    h.bridge.close("stopped");
    raw.destroy();
  });

  it("refreshes socket tokens and activity on bidirectional traffic with throttling", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-25T00:00:00Z"));
      const h = harness();
      await h.send("ws.route", ["/live", {}]);
      await h.send("ws.upgrade", ["/raw", {}]);
      const onWs = h.ctx.ws.route.mock.calls[0][1] as (
        c: unknown,
      ) => Promise<void>;
      const onUpgrade = h.ctx.ws.upgrade.mock.calls[0][1] as (
        req: unknown,
        sock: unknown,
        head: Buffer,
        userId: string,
      ) => void;

      const touchSpy = vi.spyOn(h.tokens, "touch");

      // 1. WebSocket: message, pong, and server-to-client port data refresh token.
      const ws = Object.assign(new EventEmitter(), {
        OPEN: 1,
        readyState: 1,
        bufferedAmount: 0,
        send: vi.fn(),
        ping: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        close: vi.fn(),
      });
      const wsPromise = onWs({
        userId: "alice",
        socket: ws,
        request: { url: "/live", headers: {} },
        clientIp: "127.0.0.1",
        requestOrigin: "http://localhost",
      });
      await Promise.resolve();
      const wsCall = h.replies.find(
        (r) => r.t === "call" && r.m === "ws.open",
      ) as Wire & { id: number; k: string; a: unknown[] };
      const wsToken = wsCall.k;
      const wsSid = (wsCall.a[2] as { $s: string }).$s;
      h.deliver({ t: "ok", id: wsCall.id, v: true });
      await wsPromise;
      h.touches.length = 0;

      ws.emit("message", Buffer.from("hi"), false);
      ws.emit("message", Buffer.from("hi2"), false);
      expect(touchSpy).toHaveBeenCalledTimes(1);
      expect(touchSpy).toHaveBeenLastCalledWith(wsToken, SOCKET_TOKEN_MS);
      expect(h.touches).toEqual(["socket"]);

      // Throttled within SOCKET_TOUCH_INTERVAL_MS, refreshes after interval.
      vi.advanceTimersByTime(SOCKET_TOUCH_INTERVAL_MS - 1);
      ws.emit("pong");
      expect(touchSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      ws.emit("pong");
      expect(touchSpy).toHaveBeenCalledTimes(2);

      // Server-to-client data refreshes token past initial SOCKET_TOKEN_MS.
      vi.advanceTimersByTime(SOCKET_TOKEN_MS / 2);
      h.deliver({
        t: "s",
        s: wsSid,
        op: "d",
        d: { d: "frame-1", b: false },
      });
      await new Promise<void>((r) => process.nextTick(r));
      expect(touchSpy).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(SOCKET_TOKEN_MS / 2 + 60_000);
      expect(h.tokens.resolve(wsToken, "docker")).not.toBeNull();
      ws.emit("close", 1000, Buffer.alloc(0));
      expect(h.tokens.resolve(wsToken, "docker")).toBeNull();

      // 2. Raw upgrade: client data and server display frames both refresh token.
      touchSpy.mockClear();
      h.touches.length = 0;
      const raw = new PassThrough();
      onUpgrade(
        { method: "GET", url: "/raw", headers: {}, httpVersion: "1.1" },
        raw,
        Buffer.alloc(0),
        "alice",
      );
      const upCall = h.replies.find(
        (r) => r.t === "call" && r.m === "ws.upgrade",
      ) as Wire & { id: number; k: string; a: unknown[] };
      const upToken = upCall.k;
      const upSid = (upCall.a[2] as { $s: string }).$s;
      h.deliver({ t: "ok", id: upCall.id, v: true });

      raw.write(Buffer.from("input-1"));
      raw.write(Buffer.from("input-2"));
      expect(touchSpy).toHaveBeenCalledTimes(1);
      expect(touchSpy).toHaveBeenLastCalledWith(upToken, SOCKET_TOKEN_MS);
      expect(h.touches).toEqual(["socket"]);

      // Advance 45 min, receive server display frame only -> token renewed.
      vi.advanceTimersByTime(45 * 60_000);
      h.deliver({ t: "s", s: upSid, op: "d", d: Buffer.from("display-frame") });
      await new Promise<void>((r) => process.nextTick(r));
      expect(touchSpy).toHaveBeenCalledTimes(2);
      expect(h.touches).toEqual(["socket", "socket"]);

      // Advance another 45 min (total 90 min > SOCKET_TOKEN_MS): token still valid!
      vi.advanceTimersByTime(45 * 60_000);
      expect(h.tokens.resolve(upToken, "docker")).not.toBeNull();

      const rawClosed = new Promise<void>((r) => raw.once("close", r));
      raw.destroy();
      await rawClosed;
      expect(h.tokens.resolve(upToken, "docker")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("socket control", () => {
  it("pings the browser for a plugin, at most once a second", () => {
    const ws = { ping: vi.fn() };
    const state = { lastPing: 0 };
    expect(socketControl({ c: "ping" }, ws, state, 10_000)).toBe(true);
    expect(socketControl({ c: "ping" }, ws, state, 10_500)).toBe(true);
    expect(ws.ping).toHaveBeenCalledTimes(1);
    socketControl({ c: "ping" }, ws, state, 11_000);
    expect(ws.ping).toHaveBeenCalledTimes(2);
  });

  it("drops unknown control messages and leaves data alone", () => {
    const ws = { ping: vi.fn() };
    const state = { lastPing: 0 };
    expect(socketControl({ c: "close-all" }, ws, state)).toBe(true);
    expect(socketControl({}, ws, state)).toBe(false);
    expect(ws.ping).not.toHaveBeenCalled();
  });
});

describe("database", () => {
  it("only lets queries touch the plugin's own tables", async () => {
    const h = harness();
    await h.send("db.define", [{ name: "items" }]);
    expect(
      await h.send("db.query", ["select * from p_docker_items", [1], "all"]),
    ).toMatchObject({ t: "ok", v: [{ ok: 1 }] });
    expect(sql.run).toHaveBeenCalledWith(
      "sqlite",
      "select * from p_docker_items",
      [1],
      "all",
    );
    const refused = await h.send("db.query", [
      "select * from users",
      [],
      "all",
    ]);
    expect(refused).toMatchObject({ t: "err", e: { code: "SANDBOX_SQL" } });
    expect(sql.run).toHaveBeenCalledTimes(1);
  });

  it("checks every statement in a batch and caps its size", async () => {
    const h = harness();
    await h.send("db.define", [{ name: "items" }]);
    expect(
      await h.send("db.batch", [
        [{ sql: "delete from p_docker_items", params: [] }],
      ]),
    ).toMatchObject({ t: "ok" });
    expect(
      await h.send("db.batch", [
        [
          { sql: "delete from p_docker_items" },
          { sql: "delete from sessions" },
        ],
      ]),
    ).toMatchObject({ t: "err", e: { code: "SANDBOX_SQL" } });
    expect(sql.batch).toHaveBeenCalledTimes(1);
    expect(await h.send("db.batch", ["nope"])).toMatchObject({
      t: "err",
      e: { code: "SANDBOX_SQL" },
    });
    const many = Array.from({ length: 501 }, () => ({
      sql: "delete from p_docker_items",
    }));
    expect(await h.send("db.batch", [many])).toMatchObject({ t: "err" });
  });

  it("checks the plugin may use the database before its first query", async () => {
    const h = harness();
    h.ctx.db.client.mockRejectedValue(new Error("no db:own"));
    for (const [method, args] of [
      ["db.query", ["select 1", [], "all"]],
      ["db.batch", [[{ sql: "select 1" }]]],
    ] as const) {
      expect(await h.send(method, [...args])).toMatchObject({
        t: "err",
        e: { message: "no db:own" },
      });
    }
    expect(sql.run).not.toHaveBeenCalled();
    expect(sql.batch).not.toHaveBeenCalled();
  });

  it("runs a few statements of one plugin at once, the rest wait", async () => {
    const h = harness();
    const release: Array<() => void> = [];
    sql.run.mockImplementation(
      () => new Promise((done) => release.push(() => done({ rows: [] }))),
    );
    const sent = Array.from({ length: 6 }, () =>
      h.send("db.query", ["select 1", [], "all"]),
    );
    await vi.waitFor(() => expect(release).toHaveLength(4), {
      interval: 2,
    });
    release.splice(0).forEach((done) => done());
    await vi.waitFor(() => expect(release).toHaveLength(2), {
      interval: 2,
    });
    release.forEach((done) => done());
    await Promise.all(sent);
    sql.run.mockReset();
  });

  it("runs the client check without handing the client out", async () => {
    const h = harness();
    expect(await h.send("db.client")).toMatchObject({ t: "ok", v: true });
    expect(await h.send("db.refs")).toMatchObject({ t: "ok", v: [] });
  });
});

describe("ssh handles", () => {
  it("hands out a handle and strips secrets without credentials:read", async () => {
    const h = harness();
    const reply = await h.send("ssh.connect", [1, {}]);
    expect(reply).toMatchObject({ t: "ok" });
    const value = (reply as { v: { client: { $ssh: string }; host: object } })
      .v;
    expect(value.client.$ssh).toMatch(/^client/);
    expect(JSON.stringify(value.host)).not.toContain("hunter2");
  });

  it("keeps the host as is with credentials:read", async () => {
    granted.credentials = true;
    const h = harness();
    const reply = (await h.send("ssh.connect", [1, {}])) as {
      v: { host: object };
    };
    expect(JSON.stringify(reply.v.host)).toContain("hunter2");
  });

  it("refuses channel methods outside the list and dead handles", async () => {
    const h = harness();
    const reply = (await h.send("ssh.connect", [1, {}])) as {
      v: { client: { $ssh: string } };
    };
    const id = reply.v.client.$ssh;
    expect(await h.send("ssh.channel", [id, "write", []])).toMatchObject({
      t: "err",
      e: { code: "SANDBOX_HANDLE" },
    });
    expect(await h.send("ssh.end", [id])).toMatchObject({ t: "ok" });
    expect(h.sshClient.end).toHaveBeenCalled();
    expect(await h.send("ssh.end", [id])).toMatchObject({
      t: "err",
      e: { code: "SANDBOX_HANDLE" },
    });
    expect(await h.send("ssh.exec", ["client999", "ls"])).toMatchObject({
      t: "err",
      e: { code: "SANDBOX_HANDLE" },
    });
  });

  it("drops the handle when the connection closes", async () => {
    const h = harness();
    const reply = (await h.send("ssh.connect", [1, {}])) as {
      v: { client: { $ssh: string } };
    };
    h.sshClient.emit("close");
    expect(await h.send("ssh.end", [reply.v.client.$ssh])).toMatchObject({
      t: "err",
      e: { code: "SANDBOX_HANDLE" },
    });
  });

  it("tells the plugin to forget a client it disposed or finished with", async () => {
    const h = harness();
    const released = () =>
      h.replies.flatMap((r) =>
        r.t === "call" && r.m === "ssh.released" ? [r.a[0]] : [],
      );
    const reply = (await h.send("ssh.connect", [1, {}])) as {
      v: { client: { $ssh: string }; dispose: { $f: string } };
    };
    await h.send(reply.v.dispose.$f, [], undefined, "fn");
    expect(released()).toEqual([reply.v.client.$ssh]);

    const done = h.send("ssh.withConnection", [1, {}, { $f: "c900" }]);
    await vi.waitFor(() =>
      expect(h.replies.some((r) => r.t === "fn" && r.f === "c900")).toBe(true),
    );
    const call = h.replies.find((r) => r.t === "fn" && r.f === "c900") as {
      id: number;
      a: [{ $ssh: string }];
    };
    h.deliver({ t: "ok", id: call.id, v: "out" } as Wire);
    expect(await done).toMatchObject({ t: "ok", v: "out" });
    expect(released()).toEqual([reply.v.client.$ssh, call.a[0].$ssh]);
  });

  it("needs a callback for withConnection", async () => {
    const h = harness();
    expect(await h.send("ssh.withConnection", [1, {}, "x"])).toMatchObject({
      t: "err",
      e: { message: "A callback is needed" },
    });
  });

  it("only allows listed sftp methods and returns plain stats", async () => {
    const h = harness();
    const conn = (await h.send("ssh.connect", [1, {}])) as {
      v: { client: { $ssh: string } };
    };
    const opened = (await h.send("ssh.sftp", [conn.v.client.$ssh])) as {
      v: { $sftp: string };
    };
    const id = opened.v.$sftp;
    expect(await h.send("sftp.call", [id, "constructor", []])).toMatchObject({
      t: "err",
      e: { message: "SFTP method constructor is not available" },
    });
    const stat = (await h.send("sftp.call", [id, "stat", ["/etc/hosts"]])) as {
      t: string;
      v: Record<string, unknown>;
    };
    expect(stat.t).toBe("ok");
    expect(stat.v).toMatchObject({
      size: 5,
      $stats: { dir: false, file: true, link: false },
    });
    expect(await h.send("sftp.end", [id])).toMatchObject({ t: "ok" });
    expect(await h.send("sftp.end", [id])).toMatchObject({ t: "err" });
  });

  it("drops an SFTP handle once its channel closed", async () => {
    const h = harness();
    const sftp = Object.assign(new EventEmitter(), { end: vi.fn() });
    h.sshClient.sftp = (cb) => cb(null, sftp);
    const conn = (await h.send("ssh.connect", [1, {}])) as {
      v: { client: { $ssh: string } };
    };
    const opened = (await h.send("ssh.sftp", [conn.v.client.$ssh])) as {
      v: { $sftp: string };
    };
    sftp.emit("close");
    expect(h.bridge.refs.has(opened.v.$sftp)).toBe(false);
  });

  it("forwards SFTP file handles and returns only the bytes read", async () => {
    const h = harness();
    const conn = (await h.send("ssh.connect", [1, {}])) as {
      v: { client: { $ssh: string } };
    };
    const opened = (await h.send("ssh.sftp", [conn.v.client.$ssh])) as {
      v: { $sftp: string };
    };
    const id = opened.v.$sftp;
    const file = await h.send("sftp.call", [id, "open", ["/file", "r"]]);
    expect(file).toMatchObject({ t: "ok", v: Buffer.from("handle") });
    expect(
      await h.send("sftp.call", [id, "read", [file.v, 4, 512]]),
    ).toMatchObject({ t: "ok", v: Buffer.from("ok") });
    expect(
      await h.send("sftp.call", [id, "read", [file.v, 256 * 1024 + 1, 0]]),
    ).toMatchObject({ t: "err", e: { message: "Invalid SFTP read range" } });
    expect(
      await h.send("sftp.call", [id, "read", [file.v, 4, 1024]]),
    ).toMatchObject({ t: "err", e: { code: 3 } });
    expect(
      await h.send("sftp.call", [
        id,
        "write",
        [file.v, Buffer.from("ok"), 512],
      ]),
    ).toMatchObject({ t: "ok", v: 2 });
    expect(
      await h.send("sftp.call", [id, "write", [file.v, Buffer.from("ok"), -1]]),
    ).toMatchObject({ t: "err", e: { message: "Invalid SFTP write range" } });
  });
});

describe("services", () => {
  it("reuses one handle per service and options and calls methods by name", async () => {
    const h = harness();
    const a = (await h.send("services.get", ["svc", { x: 1 }])) as {
      v: { $svc: string };
    };
    const b = (await h.send("services.get", ["svc", { x: 1 }])) as {
      v: { $svc: string };
    };
    expect(a.v.$svc).toBe(b.v.$svc);
    expect(h.ctx.services.get).toHaveBeenCalledTimes(1);
    expect(
      await h.send("services.call", [a.v.$svc, "list", [1, 2]]),
    ).toMatchObject({ t: "ok", v: ["listed", 1, 2] });
  });

  it("refuses odd names, asUser by call and missing methods", async () => {
    const h = harness();
    const a = (await h.send("services.get", ["svc"])) as {
      v: { $svc: string };
    };
    for (const name of ["asUser", "a.b", "__proto__x;"]) {
      expect(await h.send("services.call", [a.v.$svc, name, []])).toMatchObject(
        { t: "err" },
      );
    }
    expect(await h.send("services.call", [a.v.$svc, "nope", []])).toMatchObject(
      { t: "err", e: { code: "SERVICE_METHOD_MISSING" } },
    );
  });

  it("makes a separate handle for asUser and reuses it", async () => {
    const h = harness();
    const a = (await h.send("services.get", ["svc"])) as {
      v: { $svc: string };
    };
    const one = (await h.send("services.asUser", [a.v.$svc, "bob"])) as {
      v: { $svc: string };
    };
    const two = (await h.send("services.asUser", [a.v.$svc, "bob"])) as {
      v: { $svc: string };
    };
    expect(one.v.$svc).toBe(two.v.$svc);
    expect(one.v.$svc).not.toBe(a.v.$svc);
    expect(
      await h.send("services.call", [one.v.$svc, "who", []]),
    ).toMatchObject({ t: "ok", v: "bob" });
  });
});

describe("audit export", () => {
  it("walks the batches and drops the handle when done", async () => {
    const h = harness();
    const opened = (await h.send("audit.exportBatches.open", [{}])) as {
      v: string;
    };
    expect(await h.send("audit.exportBatches.next", [opened.v])).toMatchObject({
      v: { done: false, value: [{ id: 1 }] },
    });
    expect(await h.send("audit.exportBatches.next", [opened.v])).toMatchObject({
      v: { done: false, value: [{ id: 2 }] },
    });
    expect(await h.send("audit.exportBatches.next", [opened.v])).toMatchObject({
      v: { done: true },
    });
    expect(await h.send("audit.exportBatches.next", [opened.v])).toMatchObject({
      t: "err",
      e: { code: "SANDBOX_HANDLE" },
    });
    expect(await h.send("audit.exportBatches.close", [opened.v])).toMatchObject(
      { t: "ok" },
    );
  });
});

describe("log and fetch", () => {
  it("writes logs at a known level, cut to 4000 characters", async () => {
    const h = harness();
    await h.send("log", ["info", "hello"]);
    await h.send("log", ["shout", "x".repeat(5000)]);
    expect(h.logs[0]).toBe("info hello");
    expect(h.logs[1]).toBe(`error ${"x".repeat(4000)}`);
  });

  it("returns fetch results as plain data", async () => {
    const h = harness();
    const reply = (await h.send("ctx.fetch", ["https://example.test", {}])) as {
      v: { status: number; body: Uint8Array };
    };
    expect(reply.v.status).toBe(201);
    expect(Buffer.from(reply.v.body).toString()).toBe("pong");
  });

  it("refuses an answer that says it is bigger than a plugin can take", async () => {
    const h = harness();
    (h.ctx.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response("pong", {
        headers: { "content-length": String(65 * 1024 * 1024) },
      }),
    );
    expect(
      await h.send("ctx.fetch", ["https://example.test", {}]),
    ).toMatchObject({ t: "err" });
  });

  it("drops a signal that arrives as plain data", async () => {
    const h = harness();
    await h.send("ctx.fetch", [
      "https://example.test",
      { method: "GET", signal: {} },
    ]);
    const init = (h.ctx.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(init).toEqual({ method: "GET" });
  });
});

describe("child processes", () => {
  it("runs in core with plain options and hands back a way to wait", async () => {
    const h = harness();
    const reply = (await h.send(
      "ctx.process.run",
      [
        "/usr/bin/opkssh",
        ["login", 5],
        { cwd: "/tmp", shell: true, env: { A: "1" } },
      ],
      h.token(),
    )) as { t: string; v: Record<string, { $f?: string }> & { pid: number } };
    expect(reply.t).toBe("ok");
    expect(h.ctx.process.run).toHaveBeenCalledWith(
      "/usr/bin/opkssh",
      ["login", "5"],
      { cwd: "/tmp", env: { A: "1" } },
    );
    expect(reply.v.pid).toBe(42);
    expect(Object.keys(reply.v).sort()).toEqual([
      "kill",
      "onStderr",
      "onStdout",
      "pid",
      "waitExit",
    ]);
    const waited = await h.send(
      String(reply.v.waitExit.$f),
      [],
      h.token(),
      "fn",
    );
    expect(waited).toMatchObject({ t: "ok", v: { code: 0, signal: null } });
  });
});

describe("ssh auth providers", () => {
  it("takes the banner hook as an async call", async () => {
    const h = harness();
    expect(
      await h.send("ctx.auth.registerSshAuthProvider", [
        { type: "x", prepare: { $f: "cf1" }, onBanner: { $f: "cf2" } },
      ]),
    ).toMatchObject({ t: "ok", v: true });
    const provider = h.ctx.auth.registerSshAuthProvider.mock.calls[0][0] as {
      remote: boolean;
      onBanner: unknown;
    };
    expect(provider.remote).toBe(true);
    expect(typeof provider.onBanner).toBe("function");
  });

  it("registers a wrapped provider with core", async () => {
    const h = harness();
    expect(
      await h.send("ctx.auth.registerSshAuthProvider", [
        { type: "vault", labelKey: "k", prepare: { $f: "cf1" } },
      ]),
    ).toMatchObject({ t: "ok", v: true });
    const provider = h.ctx.auth.registerSshAuthProvider.mock.calls[0][0] as {
      type: string;
      prepare: unknown;
    };
    expect(provider.type).toBe("vault");
    expect(typeof provider.prepare).toBe("function");
  });
});

describe("closing", () => {
  it("answers 503 for routes after the process is gone", async () => {
    const h = harness();
    await h.send("http.router", [{}]);
    h.bridge.close("stopped");
    const res = {
      code: 0,
      body: undefined as unknown,
      status(c: number) {
        this.code = c;
        return this;
      },
      json(b: unknown) {
        this.body = b;
      },
    };
    await dispatchHttp(h.bridge, {} as never, res as never, () => {});
    expect(res.code).toBe(503);
  });

  it("mints a callback token for the current actor", () => {
    const h = harness();
    const t = runAsActor("carol", "request", () =>
      h.bridge.mintForCurrentActor(),
    );
    expect(t).toBeTruthy();
  });
});

describe("login methods", () => {
  it("registers a wrapped method and refuses a bad one", async () => {
    const h = harness();
    expect(
      await h.send("ctx.auth.registerLoginMethod", [
        { id: "m", labelKey: "k", kind: "form", verify: { $f: "cf1" } },
      ]),
    ).toMatchObject({ t: "ok", v: true });
    const method = h.ctx.auth.registerLoginMethod.mock.calls[0][0] as {
      id: string;
      verify: unknown;
    };
    expect(method.id).toBe("m");
    expect(typeof method.verify).toBe("function");
    expect(
      await h.send("ctx.auth.registerLoginMethod", [
        { id: "m", labelKey: "k", kind: "magic" },
      ]),
    ).toMatchObject({ t: "err", e: { code: "SANDBOX_VALUE" } });
  });

  it("registers a keyboard-interactive handler marked remote", async () => {
    const h = harness();
    expect(
      await h.send("ctx.auth.registerKeyboardInteractiveHandler", [
        { id: "k", label: "K", detect: { $f: "cf1" } },
      ]),
    ).toMatchObject({ t: "ok", v: true });
    const handler = h.ctx.auth.registerKeyboardInteractiveHandler.mock
      .calls[0][0] as { remote: boolean };
    expect(handler.remote).toBe(true);
  });

  it("finishes a redirect login only inside a live request of the plugin", async () => {
    const h = harness();
    expect(
      await h.send("ctx.auth.completeRedirectLogin", ["m"], h.token()),
    ).toMatchObject({ t: "err", e: { code: "SANDBOX_UNSUPPORTED" } });
    expect(h.ctx.auth.completeRedirectLogin).not.toHaveBeenCalled();

    const token = h.token();
    const res = { headersSent: false, redirect: vi.fn() };
    const live = { req: { url: "/callback" }, res, handedOff: false };
    (
      h.bridge as unknown as { liveRequests: Map<string, unknown> }
    ).liveRequests.set(token, live);
    expect(
      await h.send("ctx.auth.completeRedirectLogin", ["m"], token),
    ).toMatchObject({ t: "ok", v: true });
    expect(h.ctx.auth.completeRedirectLogin).toHaveBeenCalledWith(
      "m",
      live.req,
      res,
    );
    expect(res.redirect).toHaveBeenCalledWith("/done");
    expect(live.handedOff).toBe(true);
  });

  it("decides an approval only inside a live request, as that request", async () => {
    const h = harness();
    const input = { approvalId: "a1", approve: false };
    expect(
      await h.send("ctx.operations.approvals.decide", [input], h.token()),
    ).toMatchObject({ t: "err", e: { code: "SANDBOX_UNSUPPORTED" } });
    expect(h.ctx.operations.approvals.decide).not.toHaveBeenCalled();

    const token = h.token();
    const live = {
      req: { userId: "alice" },
      res: { headersSent: false },
      handedOff: false,
    };
    (
      h.bridge as unknown as { liveRequests: Map<string, unknown> }
    ).liveRequests.set(token, live);
    expect(
      await h.send("ctx.operations.approvals.decide", [input], token),
    ).toMatchObject({ t: "ok", v: { status: "success" } });
    expect(h.ctx.operations.approvals.decide).toHaveBeenCalledWith(
      input,
      live.req,
    );
  });
});
