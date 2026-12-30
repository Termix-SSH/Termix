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
import { manifest as featureManifest } from "../../../features/secret-sources/manifest.js";
import { migrations } from "../../../features/secret-sources/migrations.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

export const manifest = featureManifest as unknown as PluginManifest;

/** A test database with the feature's migration applied. */
export async function createFeatureDb(): Promise<TestDb> {
  const db = await createTestDb("secret-sources", { skipMigrations: true });
  for (const migration of migrations.sqlite) db.sqlite.exec(migration.sql);
  return db;
}

export const ALL_PERMISSIONS = [
  "credentials.view",
  "credentials.create",
  "credentials.edit",
  "credentials.delete",
];

export interface TestServer {
  db: TestDb;
  mock: MockPluginContext;
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
    // Route bodies vary per test; asserting on them is the point.
  ) => Promise<{ status: number; body: any }>;
  /** Every route as "METHOD /path", sorted. */
  routes: () => string[];
  close: () => Promise<void>;
}

/**
 * The feature activated against a real in-memory database, its router mounted
 * on an express app the way core mounts it: JSON parsed, the acting user set
 * from the request, everything else left to the feature.
 */
export async function startServer(
  options: {
    permissions?: string[];
    users?: string[];
    fetch?: (url: string, init?: unknown) => Promise<Response>;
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
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions: options.permissions ?? ALL_PERMISSIONS,
    fetch: options.fetch as never,
  });

  const { activate } =
    await import("../../../features/secret-sources/activate.js");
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
    routes: () =>
      router!.stack
        .flatMap(({ route }) =>
          route
            ? route.stack.map(
                ({ method }) => `${method.toUpperCase()} ${route.path}`,
              )
            : [],
        )
        .filter((route, at, all) => all.indexOf(route) === at)
        .sort(),
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
