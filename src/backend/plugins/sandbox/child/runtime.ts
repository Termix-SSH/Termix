/**
 * The plugin process. Builds a ctx whose every method is a call to core,
 * imports the plugin and runs its activate.
 *
 * What stays here instead of crossing: the plugin's own Express router (core
 * forwards matched requests), its table objects (built from the same
 * definitions), currentActor() and the disposables bag. ssh2 clients,
 * sockets and the database stay in core and are reached through handles.
 */
// First, before anything a plugin could load, as a backstop to --import.
import "./harden.js";
import tls from "node:tls";
import { createChildSyncHost } from "./sync-host.js";
import {
  type AnyFn,
  type InitConfig,
  loadTableNames,
  config,
  setConfig,
  disposables,
  endpoint,
  hybrid,
  setPath,
} from "./process.js";
import { buildCtx } from "./build-ctx.js";
import { loadExpress } from "./http-routes.js";

/** This process never sees NODE_EXTRA_CA_CERTS, so core hands the certificates over. */
function trustExtraCertificates(certs: unknown): void {
  if (!Array.isArray(certs) || certs.length === 0) return;
  const api = tls as typeof tls & {
    getCACertificates?: (type: "default") => string[];
    setDefaultCACertificates?: (certs: string[]) => void;
  };
  if (!api.getCACertificates || !api.setDefaultCACertificates) return;
  const extra = certs.filter(
    (cert): cert is string => typeof cert === "string",
  );
  api.setDefaultCACertificates([
    ...new Set([...api.getCACertificates("default"), ...extra]),
  ]);
}

// --expose-gc. The plugin can call it too, which only slows its own process.
const collect = (globalThis as { gc?: () => void }).gc;

let pluginModule: { activate?: AnyFn; deactivate?: AnyFn } = {};

const SYNC_HOST = "sync.host"; // plugin-id-ok: ctx.sync is a core namespace

endpoint.handle("init", async ([cfg]) => {
  setConfig(cfg as InitConfig);
  try {
    trustExtraCertificates(config.extraCaCertificates);
  } catch {
    // A bad certificate only means the plugin trusts the usual roots.
  }
  await loadExpress();
  await loadTableNames();
  pluginModule = (await import(config.entryUrl)) as typeof pluginModule;
  const def = (pluginModule as { default?: typeof pluginModule }).default;
  if (!pluginModule.activate && def) pluginModule = def;
  return true;
});

endpoint.handle("activate", async () => {
  if (typeof pluginModule.activate !== "function") {
    throw new Error(
      `Plugin ${config.pluginId} backend entry does not export an activate(ctx) function`,
    );
  }
  const ctx = buildCtx();
  if (config.manifest.capabilities?.includes("sync:provide")) {
    setPath(ctx, SYNC_HOST, await createChildSyncHost(endpoint, hybrid));
  }
  await pluginModule.activate(ctx);
  // Drop the garbage left from loading modules so it is not held for good.
  collect?.();
  setTimeout(() => collect?.(), 1000).unref();
  return true;
});

endpoint.handle("deactivate", async () => {
  try {
    await pluginModule.deactivate?.();
  } finally {
    for (const dispose of disposables.splice(0).reverse()) {
      try {
        await dispose();
      } catch {
        // keep going
      }
    }
  }
  return true;
});

/**
 * The plugin's own TCP and UDP sockets and listeners. Core talks to this
 * process over stdio, so every one of these is the plugin's, and core does
 * not stop a process that still has one open.
 */
function openSockets(): number {
  try {
    return process
      .getActiveResourcesInfo()
      .filter((name) => /^(TCP|UDP|TLS)/.test(name)).length;
  } catch {
    return 0;
  }
}

endpoint.handle("ping", () => ({
  cpu: process.cpuUsage(),
  rss: process.memoryUsage().rss,
  pending: endpoint.pendingCount,
  sockets: openSockets(),
}));

process.on("disconnect", () => process.exit(0));
