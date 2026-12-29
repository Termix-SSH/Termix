import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Router } from "express";
import { createMockCtx, createTestDb } from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest } from "../../../features/saved-workspaces/manifest.js";
import { migrations } from "../../../features/saved-workspaces/migrations.js";
import { start } from "../../../features/saved-workspaces/index.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

export const PAYLOAD = {
  version: 2,
  tabs: [{ slotId: "a", type: "terminal", hostSyncId: "h", label: "web" }],
  activeSlotId: "a",
};

/** The feature on its own database, with a server in front of its routes. */
export async function startServer(
  permissions: string[] = ["saved-workspaces.use"],
) {
  const db = await createTestDb("saved-workspaces", { skipMigrations: true });
  for (const migration of migrations.sqlite) db.sqlite.exec(migration.sql);
  for (const user of ["user-1", "user-2"]) {
    db.sqlite
      .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
      .run(user, user);
  }
  let router: Router | null = null;
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest: manifest as unknown as PluginManifest,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions,
  });
  const synced: any[] = [];
  mock.ctx.sync.registerEntity = (entity: any) => void synced.push(entity);
  await start(await featureContextOf(mock));

  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") ?? undefined);
    (req as any).userId = req.header("x-test-user");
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
    async request(
      method: string,
      path: string,
      body?: unknown,
      user = "user-1",
    ) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as any };
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
