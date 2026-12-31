import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Router } from "express";
import {
  createMockCtx,
  createTestDb,
  type MockPluginContext,
  type TestDb,
} from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest as manifestJson } from "../../../features/snippets/manifest.js";
import { migrations } from "../../../features/snippets/migrations.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

/** A test database with the feature's own migrations applied. */
export async function createFeatureDb(
  options: Parameters<typeof createTestDb>[1] = {},
): Promise<TestDb> {
  const db = await createTestDb("snippets", {
    skipMigrations: true,
    before: options.before,
  });
  for (const migration of migrations.sqlite) {
    db.sqlite.exec(migration.sql);
    db.applied.push(migration.id);
  }
  return db;
}
export const manifest = manifestJson as unknown as PluginManifest;

export interface TestServer {
  db: TestDb;
  mock: MockPluginContext;
  /** What was registered for sync, with what only a feature may add. */
  synced: Array<[any, any]>;
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
  ) => Promise<{ status: number; body: any }>;
  close: () => Promise<void>;
}

export async function startServer(
  options: {
    permissions?: string[];
    users?: string[];
    capabilities?: string[];
    shareableUsers?: { id: string; username: string }[];
    shareableRoles?: { id: number; name: string; displayName: string }[];
  } = {},
): Promise<TestServer> {
  const db = await createFeatureDb();
  for (const user of options.users ?? ["user-1", "user-2"]) {
    db.sqlite
      .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
      .run(user, user);
  }

  let router: Router | null = null;
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    // The rules of the plugin process it runs in.
    sandbox: true,
    capabilities: options.capabilities ?? manifest.capabilities,
    db: db.database,
    shareableUsers: options.shareableUsers,
    shareableRoles: options.shareableRoles,
    router: () => (router = express.Router()),
    permissions: options.permissions ?? [
      "snippets.view",
      "snippets.create",
      "snippets.edit",
      "snippets.delete",
      "snippets.share",
    ],
  });

  const synced: Array<[any, any]> = [];
  const register = mock.ctx.sync.registerEntity;
  mock.ctx.sync.registerEntity = (...args: any[]) => {
    synced.push(args as [any, any]);
    register(args[0]);
  };

  const { activate } = await import("../../../features/snippets/activate.js");
  await activate(await featureContextOf(mock));

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") ?? undefined);
    next();
  });
  app.use((req, res, next) => router!(req, res, next));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  return {
    db,
    mock,
    synced,
    async request(method, path, { user = "user-1", body: given } = {}) {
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
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
