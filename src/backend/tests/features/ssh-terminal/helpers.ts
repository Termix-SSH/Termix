import http from "node:http";
import type { AddressInfo } from "node:net";
import { migrations } from "../../../features/ssh-terminal/migrations.js";
import express, { type Router } from "express";
import {
  createMockCtx,
  createTestDb,
  type MockPluginContext,
  type TestDb,
} from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import type { PluginHostSummary } from "../../../plugins/sdk/backend.js";
import { featureContextOf } from "../../fixtures/feature-context.js";
import { manifest as manifestJson } from "../../../features/ssh-terminal/manifest.js";

export async function createHistoryDb(
  options: Parameters<typeof createTestDb>[1] = {},
) {
  const db = await createTestDb("ssh-terminal", {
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
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
    // Route bodies vary per test; asserting on them is the point.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) => Promise<{ status: number; body: any }>;
  close: () => Promise<void>;
}

/**
 * The plugin activated against a real in-memory database, its router mounted
 * the way core mounts it, with the acting user taken from a test header.
 */
export async function startServer(
  options: {
    permissions?: string[];
    settings?: Record<string, unknown>;
    hosts?: PluginHostSummary[];
  } = {},
): Promise<TestServer> {
  const db = await createHistoryDb();
  for (const user of ["user-1", "user-2"]) {
    db.sqlite
      .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
      .run(user, user);
  }
  db.sqlite.exec("INSERT INTO ssh_data (id) VALUES (1), (2)");

  let router: Router | null = null;
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions: options.permissions,
    settings: options.settings,
    hosts: options.hosts,
  });

  const { activate } =
    await import("../../../features/ssh-terminal/activate.js");
  await activate(await featureContextOf(mock));

  const app = express();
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
    async request(method, path, { user = "user-1", body: given } = {}) {
      const body = method === "GET" ? undefined : given;
      // FormData goes as multipart, with fetch setting the boundary.
      const multipart = body instanceof FormData;
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          "x-test-user": user,
          ...(body !== undefined && !multipart
            ? { "content-type": "application/json" }
            : {}),
        },
        body: multipart
          ? body
          : body !== undefined
            ? JSON.stringify(body)
            : undefined,
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      for (const dispose of [...mock.disposals].reverse()) await dispose();
      db.close();
    },
  };
}
