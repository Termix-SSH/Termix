import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import express, { type Router } from "express";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMockCtx } from "../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../plugins/sdk/manifest.js";
import { featureContextOf } from "../fixtures/feature-context.js";
import { oldDatabase, oldEncryptionKey } from "../fixtures/old-database.js";

/** A 26.12 server where every remote desktop host went through guacd. */

const alerts = vi.fn(async () => 1);
vi.mock("../../notify/core-notify.js", () => ({ sendCoreAlert: alerts }));

const PLUGIN = "remote-desktop";
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-guacd-"));
  vi.resetModules();
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("ALLOW_EMPTY_DATA_DIR", "true");
  vi.stubEnv("VERSION", "27.1.0");
  vi.stubEnv("DATABASE_KEY", "a".repeat(64));
  vi.stubEnv("DB_FILE_ENCRYPTION", "false");
  vi.stubEnv("ENCRYPTION_KEY", oldEncryptionKey("26.12.2"));
  vi.stubEnv("JWT_SECRET", "b".repeat(64));
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("opens a 26.12 host with its own guacd in the engine, unedited", async () => {
  const file = path.join(dir, "db.sqlite");
  fs.writeFileSync(file, oldDatabase("26.12.2"));
  const old = new Database(file);
  const hostId = old
    .prepare("SELECT id FROM ssh_data ORDER BY id LIMIT 1")
    .pluck()
    .get() as number;
  const save = old.prepare(
    "INSERT OR REPLACE INTO plugin_settings (plugin_id, scope, scope_id, key, value) VALUES (?, ?, ?, ?, ?)",
  );
  const admin = {
    enabled: true,
    useGuacd: true,
    guacdUrl: "guacd:4822",
    hostGuacd: { [hostId]: { hostname: "guacd.lan", port: 4823 } },
    hostGuacdMigrated: true,
  };
  const guacamoleConfig = {
    "guacd-hostname": "guacd.lan",
    "guacd-port": "4823",
    "color-depth": 16,
  };
  for (const [key, value] of Object.entries(admin)) {
    // SQLite counts two null ids as different, so REPLACE would add a row.
    old
      .prepare(
        "DELETE FROM plugin_settings WHERE plugin_id = ? AND scope = 'admin' AND key = ?",
      )
      .run(PLUGIN, key);
    save.run(PLUGIN, "admin", null, key, JSON.stringify(value));
  }
  for (const [key, value] of Object.entries({
    enableRdp: true,
    guacamoleConfig,
  })) {
    save.run(PLUGIN, "host", String(hostId), key, JSON.stringify(value));
  }
  old.close();

  const db = await import("../../database/db/index.js");
  const { getSqlite } = await import("../../database/db/connection.js");
  await db.initializeDatabase();
  const { runCoreBootMigrations } = await import("../../boot.js");
  await runCoreBootMigrations();
  const rows = getSqlite()
    .prepare(
      "SELECT scope, scope_id AS id, key, value FROM plugin_settings WHERE plugin_id = ? AND scope IN ('admin', 'host')",
    )
    .all(PLUGIN) as {
    scope: string;
    id: string | null;
    key: string;
    value: string;
  }[];
  const name = getSqlite()
    .prepare("SELECT name FROM ssh_data WHERE id = ?")
    .pluck()
    .get(hostId) as string;

  // The admins hear about it, once, with this host's name.
  const { tellAdminsGuacdIsGone } =
    await import("../../upgrade/guacd-retirement.js");
  await tellAdminsGuacdIsGone({});
  await tellAdminsGuacdIsGone({});
  expect(alerts).toHaveBeenCalledOnce();
  expect(JSON.stringify(alerts.mock.calls[0])).toContain(name);
  db.closeDatabase();

  // The feature on exactly the settings the upgraded database holds.
  const { manifest } =
    await import("../../features/remote-desktop/manifest.js");
  const { activate } =
    await import("../../features/remote-desktop/activate.js");
  const { GuacamoleTokenService } =
    await import("../../features/remote-desktop/token-service.js");
  const minted = vi.spyOn(GuacamoleTokenService.prototype, "encryptToken");
  let router: Router | null = null;
  const mock = createMockCtx({
    sandbox: true,
    pluginId: PLUGIN,
    manifest: manifest as unknown as PluginManifest,
    capabilities: (manifest as unknown as PluginManifest).capabilities,
    router: () => (router = express.Router()),
    protocolTargets: {
      [`${hostId}:rdp`]: {
        host: {
          id: hostId,
          name,
          ip: "10.0.0.7",
          port: 22,
          ownerUserId: "user-1",
          jumpHosts: [],
        },
        shared: false,
        auth: {
          authType: "direct",
          username: "admin",
          password: "secret",
          fields: {},
        },
      },
    },
  });
  for (const { scope, id, key, value } of rows) {
    if (scope === "admin") await mock.ctx.settings.set(key, JSON.parse(value));
    else await mock.ctx.settings.setHost(Number(id), key, JSON.parse(value));
  }
  await activate(await featureContextOf(mock));
  const app = express();
  app.use(express.json());
  app.use((_req, _res, next) => {
    mock.setActor("user-1");
    next();
  });
  app.use((req, res, next) => router!(req, res, next));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(
      `http://127.0.0.1:${port}/connect-host/${hostId}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ protocol: "rdp" }),
      },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, string>;
    // Only the engine knows a session's id before it opens.
    expect(body.guacamoleConnectionId).toBe(`$${body.termixConnectId}`);
    const { connection } = minted.mock.calls.at(-1)![0];
    expect(connection).toMatchObject({
      type: "rdp",
      settings: { hostname: "10.0.0.7", port: 3389, "color-depth": 16 },
    });
    expect(JSON.stringify(connection)).not.toContain("guacd");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const dispose of [...mock.disposals].reverse()) await dispose();
  }
}, 30_000);
