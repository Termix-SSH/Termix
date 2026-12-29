/**
 * Sync between versions. The fixture holds every /sync/v2 request the phone
 * app and the Sync 1.3.2 desktop engine make, with the answers of a real
 * Termix 26.12.1 server.
 *
 * Old clients with a new server: each recorded request is sent to the
 * built-in sync feature, which must answer with the same status and at least
 * the same fields.
 *
 * A new client with an old server: a server built from the recorded answers
 * stands in for 26.12.1, and the new desktop links to it and syncs.
 */

import fs from "node:fs";
import path from "node:path";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import type {
  PluginSyncHost,
  SyncPushOp,
} from "../../../plugins/sdk/backend.js";
import { manifest as manifestJson } from "../../../features/sync/manifest.js";
import { activate } from "../../../features/sync/activate.js";
import { EngineManager } from "../../../features/sync/engines.js";
import { createClientRouter } from "../../../features/sync/client-routes.js";
import { createSyncDb } from "./sync-db.js";
import { DESKTOP_USER, SERVER_USER, Side, createHost } from "./fake-host.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

const manifest = manifestJson as unknown as PluginManifest;

interface Recorded {
  name: string;
  method: "GET" | "POST";
  path: string;
  auth: string | null;
  body: unknown;
  status: number;
  syncHeader: string | null;
  response: any;
}

const calls = (
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "fixtures", "server-26.12.1.json"),
      "utf8",
    ),
  ) as { calls: Recorded[] }
).calls;

const recorded = (name: string): Recorded => {
  const call = calls.find((c) => c.name === name);
  if (!call) throw new Error(`No recorded call ${name}`);
  return call;
};

// Lists whose items come from the server's own data, not the protocol.
const LOOSE = new Set(["plugins", "registryKeys"]);

/** Fields of the old answer that the new one lacks or types differently. */
function missing(old: unknown, now: unknown, at = ""): string[] {
  if (Array.isArray(old)) {
    if (!Array.isArray(now)) return [`${at} is not a list`];
    const name = at.split(".").pop() ?? "";
    if (LOOSE.has(name)) return [];
    if (old.length && !now.length) return [`${at} is empty`];
    const out: string[] = [];
    for (let i = 0; i < Math.min(old.length, now.length); i++)
      out.push(...missing(old[i], now[i], `${at}[${i}]`));
    return out;
  }
  if (old && typeof old === "object") {
    if (!now || typeof now !== "object" || Array.isArray(now))
      return [`${at} is not an object`];
    const out: string[] = [];
    for (const [key, value] of Object.entries(old)) {
      if (!(key in now)) out.push(`${at}.${key} is missing`);
      // A row is whatever the entity holds, which differs per install.
      else if (key !== "row")
        out.push(...missing(value, (now as any)[key], `${at}.${key}`));
    }
    return out;
  }
  if (old !== null && now !== null && typeof old !== typeof now)
    return [`${at} was ${typeof old}, now ${typeof now}`];
  return [];
}

function listen(app: express.Express): Promise<Server> {
  return new Promise((resolve) => {
    const http = app.listen(0, "127.0.0.1", () => resolve(http));
  });
}

const urlOf = (http: Server) =>
  `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

const servers: Server[] = [];
const managers: EngineManager[] = [];

afterEach(async () => {
  for (const manager of managers.splice(0)) manager.stopAll();
  for (const http of servers.splice(0))
    await new Promise((resolve) => http.close(resolve));
});

type Handle = (req: unknown, res: unknown, next: () => void) => unknown;

/**
 * The new server: the built-in sync feature over a fake core whose sessions
 * work like core's, so a missing or ended token gets a 401.
 */
async function newServer() {
  const side = new Side({ embedded: false, entityType: "hosts" });
  const base = createHost(side);
  const sessions = new Map<string, string>();
  let issued = 0;
  const host: PluginSyncHost = {
    ...base,
    info: { appName: async () => "Termix", version: () => "27.1.0" },
    sessions: {
      ...base.sessions,
      middleware: () => (req: any, res: any, next: () => void) => {
        const header = String(req.headers.authorization ?? "");
        const token = header.startsWith("Bearer ") ? header.slice(7) : "";
        if (!token)
          return res
            .status(401)
            .json({ error: "Missing authentication token" });
        const sessionId = sessions.get(token);
        if (!sessionId) return res.status(401).json({ error: "Invalid token" });
        req.userId = SERVER_USER;
        req.sessionId = sessionId;
        next();
      },
      issueDesktop: async () => {
        const token = `device-token-${++issued}`;
        sessions.set(token, token);
        return token;
      },
      revoke: async (id: string) => {
        for (const [token, sessionId] of sessions)
          if (sessionId === id) sessions.delete(token);
      },
      find: async () => ({
        expiresAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
        deviceInfo: "Phone (sync)",
      }),
      findUser: async (userId: string) => ({ id: userId, username: "compat" }),
    },
    hosts: {
      findForSync: async (_userId: string, syncId: string) => {
        const rows = side.rowsOf(SERVER_USER);
        const index = [...rows.keys()].indexOf(syncId);
        return index < 0
          ? null
          : { id: index + 1, name: String(rows.get(syncId)!.name) };
      },
      statusBySyncId: async () => ({}),
    },
  } as PluginSyncHost;
  host.entities = {
    ...base.entities,
    idsOf: async (_type, _userId, syncIds) => {
      const known = [...side.rowsOf(SERVER_USER).keys()];
      return Object.fromEntries(
        syncIds
          .filter((id) => known.includes(id))
          .map((id) => [id, known.indexOf(id) + 1]),
      );
    },
  };

  const db = await createSyncDb();
  db.sqlite.exec(
    `INSERT INTO users (id, username) VALUES ('${SERVER_USER}', 'compat')`,
  );
  const mock = createMockCtx({
    pluginId: "sync",
    db: db.database,
    manifest,
    capabilities: manifest.capabilities,
    syncHost: host,
  });
  let handle: Handle | null = null;
  const ctx = {
    ...(await featureContextOf(mock)),
    sync: {
      ...mock.ctx.sync,
      provide: (provider: { handle: Handle }) => {
        handle = provider.handle;
        return () => {};
      },
    },
  };
  await activate(ctx as never);
  const app = express();
  app.use(express.json());
  app.use("/sync", (req, res, next) => handle!(req, res, next));
  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  const login = (token: string) => sessions.set(token, `login-${token}`);
  return { app, side, login };
}

describe("old clients with a new server", () => {
  it("answers every recorded phone and desktop request like 26.12.1", async () => {
    const { app, side, login } = await newServer();
    // The recorded server had two account rows and one host before the
    // first pull, so its change numbers line up with these.
    side.put(SERVER_USER, "seed-profile", "profile");
    side.put(SERVER_USER, "seed-defaults", "defaults");
    side.put(
      SERVER_USER,
      "e112c096-7b18-4723-8368-7797af4e712b",
      "compat-host",
    );

    const tokens = new Map<string, string>();
    for (const name of ["<login>", "<login2>"]) {
      const token = `login-token-${tokens.size + 1}`;
      tokens.set(name, token);
      login(token);
    }

    for (const call of calls) {
      const method = call.method === "GET" ? "get" : "post";
      let req = request(app)[method](call.path);
      if (call.auth)
        req = req.set("Authorization", `Bearer ${tokens.get(call.auth)}`);
      const res =
        call.body === null ? await req : await req.send(call.body as object);

      expect({ call: call.name, status: res.status }).toEqual({
        call: call.name,
        status: call.status,
      });
      if (call.syncHeader)
        expect(res.headers["x-termix-sync"]).toBe(call.syncHeader);
      expect({
        call: call.name,
        missing: missing(call.response, res.body),
      }).toEqual({
        call: call.name,
        missing: [],
      });
      // A link answer names the device token the next requests send.
      if (call.path === "/sync/v2/link" && res.status === 200)
        tokens.set(call.response.token, res.body.token);
    }
  });

  it("keeps the phone's device id and client type", async () => {
    const { app, login } = await newServer();
    login("phone-login");
    const link = recorded("link-mobile");
    const linked = await request(app)
      .post(link.path)
      .set("Authorization", "Bearer phone-login")
      .send(link.body as object);
    const devices = await request(app)
      .get("/sync/v2/devices")
      .set("Authorization", `Bearer ${linked.body.token}`);
    expect(devices.body.devices).toEqual([
      expect.objectContaining({
        deviceId: "compat-phone-0001",
        clientType: "mobile",
        name: "Compat phone",
      }),
    ]);
  });
});

/** A 26.12.1 server made from the recorded answers. */
async function oldServer(newer: { type: string; change: object }[] = []) {
  const LOGIN = "old-login-token";
  const DEVICE = "old-device-token";
  const feed: any[] = [
    ...recorded("changes-first").response.changes,
    ...recorded("changes-since").response.changes,
  ];
  for (const { change } of newer)
    feed.push({ ...change, seq: feed[feed.length - 1].seq + 1 });
  const entityTypes = [
    ...(recorded("changes-first").response.entityTypes as { type: string }[]),
    ...newer.map(({ type }) => ({ type })),
  ];
  const [ok, conflict, rejected] = recorded("push").response.results;
  const state = {
    linkBody: null as unknown,
    pushed: [] as SyncPushOp[],
    unlinked: false,
    unexpected: [] as string[],
  };
  const signedOut = recorded("after-unlink").response;
  const auth =
    (token: string) =>
    (req: express.Request, res: express.Response, next: () => void) => {
      if (req.headers.authorization === `Bearer ${token}`) return next();
      res.status(401).json(signedOut);
    };

  const app = express();
  app.use(express.json());
  app.get("/sync/v2/info", (_req, res) => {
    const info = recorded("info");
    res.setHeader("X-Termix-Sync", info.syncHeader!);
    res.json(info.response);
  });
  app.post("/sync/v2/link", auth(LOGIN), (req, res) => {
    state.linkBody = req.body;
    res.json({ ...recorded("link-desktop").response, token: DEVICE });
  });
  app.get("/sync/v2/changes", auth(DEVICE), (req, res) => {
    const cursor = Number(req.query.cursor ?? 0);
    const limit = Number(req.query.limit ?? 1000);
    const types =
      typeof req.query.types === "string" ? req.query.types.split(",") : null;
    const after = feed.filter(
      (c) => c.seq > cursor && (!types || types.includes(c.entityType)),
    );
    const page = after.slice(0, limit);
    res.json({
      changes: page,
      nextCursor: page.length ? page[page.length - 1].seq : cursor,
      hasMore: after.length > limit,
      entityTypes,
    });
  });
  app.post("/sync/v2/push", auth(DEVICE), (req, res) => {
    const ops = (req.body?.ops ?? []) as SyncPushOp[];
    if (!Array.isArray(req.body?.ops) || !ops.length)
      return res.status(400).json(recorded("push-empty").response);
    const results = ops.map((op) => {
      const ids = { syncId: op.syncId, entityType: op.entityType };
      if (!entityTypes.some((t) => t.type === op.entityType))
        return { ...rejected, ...ids };
      const existing = feed.find((c) => c.syncId === op.syncId);
      if (existing && existing.revision !== op.baseRevision)
        return {
          ...conflict,
          ...ids,
          revision: existing.revision,
          row: existing.row,
        };
      state.pushed.push(op);
      return { ...ok, ...ids, revision: (existing?.revision ?? 0) + 1 };
    });
    res.json({ results });
  });
  app.get("/sync/v2/plugins", auth(DEVICE), (_req, res) => {
    res.json(recorded("plugins").response);
  });
  app.post("/sync/v2/session/refresh", auth(DEVICE), (_req, res) => {
    res.json(recorded("refresh").response);
  });
  app.post("/sync/v2/unlink", auth(DEVICE), (_req, res) => {
    state.unlinked = true;
    res.json(recorded("unlink").response);
  });
  app.use((req, res) => {
    state.unexpected.push(`${req.method} ${req.path}`);
    res.status(404).json({ error: "Not found" });
  });

  const http = await listen(app);
  servers.push(http);
  return { url: urlOf(http), state, LOGIN };
}

describe("a new desktop with a 26.12.1 server", () => {
  it("links, pulls the server's hosts and pushes its own", async () => {
    const old = await oldServer();
    const desktop = new Side({
      embedded: true,
      entityType: "hosts",
      serverUrl: () => old.url,
    });
    desktop.put(DESKTOP_USER, "made-offline", "laptop host");
    const host = createHost(desktop);
    const log = { error: vi.fn(), warn: vi.fn() };
    const manager = new EngineManager(host, log);
    managers.push(manager);
    const client = express();
    client.use(express.json());
    client.use(
      "/sync",
      createClientRouter(host, manager, async () => "desktop-0001", log),
    );

    const probe = await request(client)
      .post("/sync/link/probe")
      .send({ serverUrl: old.url });
    expect(probe.body).toMatchObject({ ok: true, version: "26.12.1" });

    const complete = await request(client)
      .post("/sync/link/complete")
      .send({ serverUrl: old.url, token: old.LOGIN });
    expect(complete.status).toBe(200);
    expect(old.state.linkBody).toMatchObject({
      clientType: "desktop",
      deviceId: "desktop-0001",
    });
    expect(desktop.link).toMatchObject({
      sessionToken: "old-device-token",
      remoteUsername: "compat",
      serverVersion: "26.12.1",
    });

    await manager.engineFor(DESKTOP_USER).syncNow();

    expect(desktop.names(DESKTOP_USER)).toEqual({
      "made-offline": "laptop host",
      "e112c096-7b18-4723-8368-7797af4e712b": "compat-host",
      "21d6af63-7abb-4324-9876-a5260e7eb97d": "pushed-host",
    });
    expect(old.state.pushed.map((op) => op.syncId)).toEqual(["made-offline"]);
    expect(desktop.link?.status).toBe("idle");
    expect(desktop.link?.lastError ?? null).toBeNull();
    expect(desktop.pluginsMirrored).toBeGreaterThanOrEqual(1);
    expect(old.state.unexpected).toEqual([]);

    const unlink = await request(client).post("/sync/link/unlink").send({});
    expect(unlink.status).toBe(200);
    expect(old.state.unlinked).toBe(true);
    expect(desktop.link).toBeNull();
  });
});

describe("a desktop with a server that syncs more than it knows", () => {
  // Every desktop since 26.10.0 skips a type it does not know, like this one.
  it("skips host templates and syncs the rest", async () => {
    const server = await oldServer([
      {
        type: "hostTemplates",
        change: {
          entityType: "hostTemplates",
          syncId: "template-1",
          revision: 1,
          deleted: false,
          row: { syncId: "template-1", name: "Web", setup: "{}" },
        },
      },
    ]);
    const desktop = new Side({
      embedded: true,
      entityType: "hosts",
      serverUrl: () => server.url,
    });
    desktop.put(DESKTOP_USER, "made-offline", "laptop host");
    const host = createHost(desktop);
    const log = { error: vi.fn(), warn: vi.fn() };
    const manager = new EngineManager(host, log);
    managers.push(manager);
    const client = express();
    client.use(express.json());
    client.use(
      "/sync",
      createClientRouter(host, manager, async () => "desktop-0001", log),
    );
    await request(client)
      .post("/sync/link/complete")
      .send({ serverUrl: server.url, token: server.LOGIN });
    await manager.engineFor(DESKTOP_USER).syncNow();

    expect(Object.keys(desktop.names(DESKTOP_USER)).sort()).toEqual([
      "21d6af63-7abb-4324-9876-a5260e7eb97d",
      "e112c096-7b18-4723-8368-7797af4e712b",
      "made-offline",
    ]);
    expect(server.state.pushed.map((op) => op.entityType)).toEqual(["hosts"]);
    expect(desktop.link?.status).toBe("idle");
    expect(desktop.link?.lastError ?? null).toBeNull();
    expect(log.error).not.toHaveBeenCalled();
  });
});
