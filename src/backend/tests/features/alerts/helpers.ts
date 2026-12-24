import { vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Router } from "express";
import {
  createMockCtx,
  createTestDb,
  type MockContextOptions,
  type MockPluginContext,
  type TestDb,
} from "../../../plugins/sdk/testing.js";
import type {
  PluginFetchInit,
  PluginNotifyHub,
} from "../../../plugins/sdk/backend.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest as manifestJson } from "../../../features/alerts/manifest.js";

import { migrations } from "../../../features/alerts/migrations.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

const core = vi.hoisted(() => ({
  settings: {} as Record<string, string>,
}));
vi.mock("../../../plugins/settings.js", async (actual) => ({
  ...(await actual<typeof import("../../../plugins/settings.js")>()),
  readCoreSetting: async (key: string) => core.settings[key] ?? null,
}));

/** A test database with the feature's own migrations applied. */
export async function createFeatureDb(
  options: Parameters<typeof createTestDb>[1] = {},
): Promise<TestDb> {
  const db = await createTestDb("alerts", {
    skipMigrations: true,
    before: options.before,
  });
  for (const migration of migrations.sqlite) {
    db.sqlite.exec(migration.sql);
    db.applied.push(migration.id);
  }
  return db;
}
const manifest = manifestJson as unknown as PluginManifest;

export interface FetchCall {
  url: string;
  init?: PluginFetchInit;
}

export interface TestServer {
  db: TestDb;
  mock: MockPluginContext;
  hub: PluginNotifyHub;
  fetches: FetchCall[];
  /** Stops the server; `keepDb` leaves the database for the next one. */
  close: (options?: { keepDb?: boolean }) => Promise<void>;
  /** Where the router is served, for a raw fetch such as the stream. */
  url: string;
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
    // Route bodies vary per test; asserting on them is the point.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) => Promise<{ status: number; body: any }>;
}

/**
 * The plugin activated against a real in-memory database, its router mounted
 * the way core mounts it, with every outbound request answered by `respond`.
 */
export async function startServer(
  options: {
    permissions?: string[];
    settings?: Record<string, unknown>;
    coreSettings?: Record<string, string>;
    respond?: (url: string, init?: PluginFetchInit) => Response;
    /** Who signed up when, in SQLite's CURRENT_TIMESTAMP form. */
    users?: Array<{ id: string; registeredAt?: string; isAdmin?: boolean }>;
    hosts?: MockContextOptions["hosts"];
    /** A database left open by an earlier server, as after a restart. */
    db?: TestDb;
  } = {},
): Promise<TestServer> {
  const db = options.db ?? (await createFeatureDb());
  // The SDK's stand-in users table has no registered_at; core's does.
  if (!options.db)
    db.sqlite.exec("ALTER TABLE users ADD COLUMN registered_at TEXT");
  const users = options.users ?? [{ id: "alice" }, { id: "bob" }];
  for (const user of options.db ? [] : users) {
    db.sqlite
      .prepare(
        "INSERT INTO users (id, username, is_admin, registered_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        user.id,
        user.id,
        user.isAdmin ? 1 : 0,
        user.registeredAt ?? "2026-01-01 00:00:00",
      );
  }

  const fetches: FetchCall[] = [];
  core.settings = options.coreSettings ?? {};
  let router: Router | null = null;
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions: options.permissions ?? ["alerts.use"],
    settings: options.settings,
    hosts: options.hosts,
    fetch: async (url, init) => {
      fetches.push({ url, init });
      return options.respond?.(url, init) ?? new Response("ok");
    },
  });

  const { activate } = await import("../../../features/alerts/activate.js");
  await activate(await featureContextOf(mock));
  const hub = mock.notifyHub.current;
  if (!hub) throw new Error("The plugin did not serve a hub");

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") || undefined);
    next();
  });
  app.use((req, res, next) => router!(req, res, next));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  return {
    db,
    mock,
    hub,
    fetches,
    url: `http://127.0.0.1:${port}`,
    async request(method, path, { user = "alice", body: given } = {}) {
      const body = method === "GET" ? undefined : given;
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          "x-test-user": user,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    async close({ keepDb = false } = {}) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      for (const dispose of [...mock.disposals].reverse()) {
        await Promise.resolve(dispose()).catch(() => {});
      }
      if (!keepDb) db.close();
    },
  };
}

/** A channel for alice through the route, returning its id. */
export async function addChannel(
  server: TestServer,
  body: Record<string, unknown>,
  user = "alice",
): Promise<number> {
  const response = await server.request("POST", "/channels", { user, body });
  if (response.status !== 201) {
    throw new Error(`channel not created: ${JSON.stringify(response.body)}`);
  }
  return response.body.id;
}

export const WEBHOOK = {
  name: "ops",
  type: "webhook",
  config: { url: "https://hooks.example/alert" },
};
