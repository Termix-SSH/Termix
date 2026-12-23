import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createSyncDb } from "./sync-db.js";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest as manifestJson } from "../../../features/sync/manifest.js";
import { activate } from "../../../features/sync/activate.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

const manifest = manifestJson as unknown as PluginManifest;

const passThrough = () => (_req: unknown, _res: unknown, next: () => void) =>
  next();

describe("sync activate", () => {
  it("starts with every provider it registers", async () => {
    const db = await createSyncDb();
    const mock = createMockCtx({
      sandbox: true,
      pluginId: "sync",
      db: db.database,
      manifest,
      capabilities: manifest.capabilities,
      syncHost: {
        embedded: false,
        info: { appName: async () => "Termix", version: () => "26.11.2" },
        links: { list: async () => [] } as never,
        sessions: {
          middleware: passThrough,
          desktopOnly: passThrough,
        } as never,
        desktop: { deviceName: () => "here" } as never,
      },
    });
    await activate(await featureContextOf(mock));
    expect(mock.hostLockProviders).toHaveLength(1);
    expect(mock.hostLockProviders[0].lockedHosts?.()).toEqual([]);
  });
});

type Handle = (req: unknown, res: unknown, next: () => void) => unknown;

async function startServer(pluginWasOff: boolean) {
  const db = await createSyncDb();
  const mock = createMockCtx({
    pluginId: "sync",
    db: db.database,
    manifest,
    capabilities: manifest.capabilities,
    syncHost: {
      embedded: false,
      info: { appName: async () => "Termix", version: () => "27.1.0" },
      links: { list: async () => [] } as never,
      sessions: { middleware: passThrough, desktopOnly: passThrough } as never,
      desktop: { deviceName: () => "here" } as never,
    },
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
  await activate(ctx as never, { pluginWasOff });
  // Mounted like core does, with core's 404 behind it.
  const app = express();
  app.use("/sync", (req, res, next) => handle!(req, res, next));
  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  const info = () => request(app).get("/sync/v2/info");
  return { mock, info };
}

describe("device sync switch", () => {
  it("answers the protocol by default", async () => {
    const { mock, info } = await startServer(false);
    expect(await mock.ctx.settings.get("deviceSync")).toBeUndefined();
    const res = await info();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ termix: true, protocol: 1 });
  });

  it("starts off when the plugin was off and lets core answer 404", async () => {
    const { mock, info } = await startServer(true);
    expect(await mock.ctx.settings.get("deviceSync")).toBe(false);
    expect((await info()).status).toBe(404);
    await mock.ctx.settings.set("deviceSync", true);
    expect((await info()).status).toBe(200);
  });
});
