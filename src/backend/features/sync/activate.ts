import crypto from "node:crypto";
import express from "express";
import type { PluginSyncHost } from "../../plugins/sdk/backend.js";
import type { SyncHostExtras } from "../../sync/host.js";
import type { FeatureContext } from "../types.js";
import { devices, siteHosts, sites, webAccounts } from "./tables.js";
import { createDeviceStore, type DeviceRow } from "./devices.js";
import { createServerRouter } from "./server-routes.js";
import { createClientRouter } from "./client-routes.js";
import { createAccountsRouter, type WebAccountRow } from "./accounts-routes.js";
import { EngineManager } from "./engines.js";
import { createSites, type SiteHostRow, type SiteRow } from "./sites.js";
import { createSitesRouter } from "./sites-routes.js";
import { registerOperations } from "./operations.js";
import { registerSiteTransport } from "./site-transport.js";
import { registerOriginTransport } from "./origin-transport.js";

const SITE_REFRESH_MS = 60_000;

interface ActivateOptions {
  /** The plugin was off before core took it over, so device sync starts off. */
  pluginWasOff?: boolean;
}

export async function activate(
  ctx: FeatureContext,
  options: ActivateOptions = {},
) {
  const host = ctx.sync.host as PluginSyncHost & SyncHostExtras;
  if (options.pluginWasOff) await ctx.settings.set("deviceSync", false);
  const devicesTable = ctx.db.define<DeviceRow>(devices);
  const webTable = ctx.db.define<WebAccountRow>(webAccounts);
  const sitesTable = ctx.db.define<SiteRow>(sites);
  const siteHostsTable = ctx.db.define<SiteHostRow>(siteHosts);
  const deviceStore = createDeviceStore(ctx, devicesTable);

  const log = {
    error: (message: string, meta?: unknown) =>
      ctx.log.error(`${message}${meta ? `: ${String(meta)}` : ""}`),
    warn: (message: string, meta?: unknown) =>
      ctx.log.warn(`${message}${meta ? `: ${JSON.stringify(meta)}` : ""}`),
  };

  const manager = new EngineManager(host, log);

  // A stable id for this install, sent when it links so a server can list it.
  const deviceId = async (): Promise<string | null> => {
    const saved = await ctx.kv.get("deviceId");
    if (typeof saved === "string" && saved) return saved;
    const created = crypto.randomUUID().replace(/-/g, "");
    await ctx.kv.set("deviceId", created);
    return created;
  };
  const siteStore = createSites(
    ctx,
    host,
    { sites: sitesTable, hosts: siteHostsTable },
    log,
  );

  const router = express.Router();
  router.use(createServerRouter(host, deviceStore, log));
  // The app's own screens talk to /plugin-api/sync, the protocol stays on /sync.
  const api = ctx.http.router();
  createAccountsRouter({ ctx, host, manager, webTable, log }, api);
  createSitesRouter(ctx, host, siteStore, log, api);
  registerSiteTransport(ctx, siteStore);
  registerOperations(ctx, siteStore);
  registerOriginTransport(ctx, host);

  // Hosts mirrored from a site stay read only here; the site is the source.
  ctx.hosts.locks.provide({
    isLocked: (hostId) => siteStore.siteNameOf(hostId) !== null,
    note: (hostId) => {
      const name = siteStore.siteNameOf(hostId);
      return name ? `Synced from ${name}. Change it on that site.` : null;
    },
    allowManualCreate: () => true,
    lockedHosts: () => siteStore.mirroredHostIds(),
  });
  await siteStore.loadMirrored();
  if (host.embedded) {
    // The same routes answer on /sync for core and on the plugin API for the
    // plugin's own screens.
    router.use(createClientRouter(host, manager, deviceId, log));
    createClientRouter(host, manager, deviceId, log, api);
  }

  ctx.sync.provide({
    handle: async (req, res, next) => {
      // With device sync off a server answers the protocol like it had no
      // sync at all. The desktop's own link routes always work.
      if (
        !host.embedded &&
        (req as express.Request).path.startsWith("/v2") &&
        (await ctx.settings.get<boolean>("deviceSync")) === false
      ) {
        next();
        return;
      }
      router(req as express.Request, res as express.Response, next);
    },
  });

  if (!host.embedded) {
    ctx.schedule.every(SITE_REFRESH_MS, () => siteStore.refreshAll(), {
      id: "sites",
    });
  }

  if (host.embedded) {
    await manager.startAll();
    void manager.applyActiveProxy().catch(() => {});
    ctx.disposables.add(() => manager.stopAll());
  }
}
