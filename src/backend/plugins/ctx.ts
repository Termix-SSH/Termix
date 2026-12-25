/**
 * Builds the ctx a plugin's activate() receives.
 *
 * Every privileged member goes through guarded(), which checks the capability
 * against the plugin's grants and writes an audit line naming the plugin and
 * the acting user. That is the whole mechanism, and it is worth being precise
 * about what it buys:
 *
 *   - It stops accidental and casual overreach. A plugin that never declared
 *     credentials:read cannot reach a secret through ctx, and a plugin that
 *     declared it leaves a trail every time it does.
 *   - It does NOT contain malicious code. A plugin runs in the server process
 *     and can import any module core can. Guarding ctx does not change that,
 *     and this file does not pretend otherwise. Trust comes from signing,
 *     review and the kill list.
 *
 * The actor never comes from plugin code. It comes from AsyncLocalStorage,
 * set by a request or by ctx.asUser, so a plugin cannot name a user and be
 * believed.
 */

import { pluginLogger } from "../logging/logger.js";
import { createPluginAuditReader } from "./ctx-audit.js";
import { createPluginNetwork } from "./ctx-probe.js";
import * as secretRegistry from "./secret-registry.js";
import { assertCapability, hasCapability } from "./permissions.js";
import { getActor } from "./actor.js";
import { createAuditCall, recordOwnAudit } from "./audit-calls.js";
import { createOwnSettings, hasOwnPermission, runAsUser } from "./own-api.js";
import { DisposableBag } from "./disposables.js";
import { createRbacMiddleware } from "./http.js";
import * as pluginSettings from "./settings.js";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import {
  type PluginContext,
  type PluginModule,
} from "@termix-ssh/plugin-sdk/backend";

import { createPluginAuth, createPluginSsh } from "./ctx-ssh-auth.js";
import { createPluginHosts } from "./ctx-hosts.js";
import { createPluginSchedule } from "./schedule.js";
import { createPluginDesktop } from "./ctx-desktop.js";
import { createPluginEvents } from "./ctx-events.js";
import { guarded, writeAudit } from "./ctx-guard.js";
import { createPluginServe } from "./ctx-serve.js";
import { createPluginSharing } from "./ctx-services.js";
import { createPluginStore } from "./ctx-store.js";
import { createPluginSync } from "./ctx-sync.js";
import { createPluginFetch, createPluginNotify } from "./ctx-notify.js";
import { createPluginJobs } from "./ctx-jobs.js";
import { createPluginOperations } from "./ctx-operations.js";
import { createPluginProcess } from "./ctx-process.js";
import { createPluginSystem } from "./ctx-system.js";
import { createPluginPlugins } from "./ctx-plugins.js";
import { createPluginUsers } from "./ctx-users.js";
import { provideDiagnosticsSection } from "../diagnostics/sections.js";
import { createPluginCredentials } from "./ctx-credentials.js";

export type { PluginModule };

export interface PluginHandle {
  module: PluginModule;
  bag: DisposableBag;
}

export function createPluginHandle(
  pluginId: string,
  module: PluginModule,
): PluginHandle {
  return {
    module,
    bag: new DisposableBag(pluginId),
  };
}

export function createPluginContext(
  manifest: PluginManifest,
  handle: PluginHandle,
): PluginContext {
  const pluginId = manifest.id;
  const audit = createAuditCall(manifest);
  const { bag } = handle;
  // Forced: a plugin cannot log as another plugin.
  const logContext = { operation: `plugin:${pluginId}` };
  const declared = manifest.capabilities;
  const reportError = (error: unknown) =>
    void reportRuntimeError(pluginId, error);
  const ownSettings = createOwnSettings(manifest, bag);

  // The one settings call that leaves the plugin's own namespace, so the one
  // that needs a capability and an audit line.
  const settingsReadCore = guarded(
    manifest,
    "settings:read-core",
    async (key: string) => pluginSettings.readCoreSetting(key),
    {
      action: "settings_read_core",
      details: () => "read a core server setting",
      once: true,
    },
  );

  const capabilitiesRequire = async (capability: string) => {
    await assertCapability(
      pluginId,
      capability,
      declared,
      "capability_require",
    );
    await writeAudit(
      manifest,
      { action: "capability_require", details: () => capability },
      { success: true },
    );
  };

  return {
    pluginId,
    manifest,

    log: {
      debug: (message) => pluginLogger.debug(message, logContext),
      info: (message) => pluginLogger.info(message, logContext),
      warn: (message) => pluginLogger.warn(message, logContext),
      error: (message, error) => pluginLogger.error(message, error, logContext),
    },

    events: createPluginEvents(manifest, bag, reportError),
    ...createPluginStore(manifest, audit),
    sync: createPluginSync(manifest, bag),
    ...createPluginSharing({ manifest, bag, audit }),
    ...createPluginServe(manifest, bag, reportError),

    settings: {
      // Reading and writing a plugin's OWN settings is ungated. The manifest
      // already declares every field, and a plugin that had to ask permission
      // to read its own configuration would be useless. Only readCore, which
      // reaches outside the plugin's namespace, is a capability.
      ...ownSettings,
      listHostValues: async (key) => {
        await assertCapability(pluginId, "hosts:read", manifest.capabilities);
        return ownSettings.listHostValues(key);
      },
      readCore: (key) => settingsReadCore(key),
    },

    rbac: {
      // A short name takes this plugin's prefix; another plugin's id or a core
      // group is used as given, which is what makes a cross-plugin check
      // expressible without letting a plugin gate its own routes on it.
      has: async (permission) =>
        hasOwnPermission(manifest, getActor(), permission),

      hasFor: async (userId, permission) =>
        hasOwnPermission(manifest, userId, permission),

      require: (permission) => createRbacMiddleware(manifest, permission),
    },

    capabilities: {
      has: (capability) => hasCapability(pluginId, capability, declared),
      require: capabilitiesRequire,
    },

    disposables: {
      add: (dispose) => {
        bag.add(dispose, "plugin resource");
      },
    },

    hosts: createPluginHosts({ manifest, bag, audit }),

    schedule: createPluginSchedule(bag, (message, error) => {
      pluginLogger.error(message, error, logContext);
      reportError(error);
    }),
    ssh: createPluginSsh({ manifest, bag, audit }),
    jobs: createPluginJobs(pluginId, bag),
    operations: createPluginOperations({ manifest, bag }),

    notify: createPluginNotify({
      manifest,
      audit,
      bag,
    }),
    fetch: createPluginFetch({ manifest, audit }),
    network: createPluginNetwork({ manifest, audit }),
    process: createPluginProcess({
      manifest,
      bag,
      audit,
    }),
    auth: createPluginAuth({ manifest, bag, audit }),
    system: createPluginSystem({ manifest, bag, audit }),
    plugins: createPluginPlugins(manifest),
    users: createPluginUsers(manifest),

    diagnostics: {
      provide: (provider) => {
        const remove = provideDiagnosticsSection(pluginId, provider);
        const drop = bag.add(remove, "diagnostics section");
        return () => {
          drop();
          remove();
        };
      },
    },

    desktop: createPluginDesktop({ manifest, bag, audit }),

    credentials: createPluginCredentials({
      manifest,
      bag,
      audit,
    }),

    audit: {
      record: (entry) => recordOwnAudit(manifest, entry),
      ...createPluginAuditReader({
        manifest,
        bag,
        audit,
      }),
    },

    /**
     * Reuse the authenticated actor, or audit a switch to a named user.
     */
    asUser: (userId, fn) =>
      runAsUser({ id: pluginId, audit }, userId, fn, () =>
        // A held capability is only usable once an admin granted it.
        assertCapability(pluginId, "users:impersonate", declared),
      ),

    currentActor: () => getActor(),
  };
}

/**
 * Feeds a route or socket error into the loader's error budget.
 *
 * Lazily imported: index.ts owns the loader and imports this module, so a
 * static import here would close the cycle.
 */
async function reportRuntimeError(
  pluginId: string,
  error: unknown,
): Promise<void> {
  try {
    const { getPluginRuntime } = await import("./index.js");
    await getPluginRuntime().loader.reportError(pluginId, error);
  } catch {
    // The budget is a safety net, not a dependency of serving a request.
  }
}

/**
 * Undoes everything the plugin registered, then runs its own deactivate().
 *
 * The plugin's cleanup runs last so it can still emit or read while shutting
 * down, and its throwing does not stop the bag from being emptied.
 */
export async function disposePluginHandle(
  handle: PluginHandle,
  pluginId: string,
  options: { runDeactivate?: boolean } = {},
): Promise<void> {
  await handle.bag.disposeAll();

  // Belt and braces: an offer made outside ctx, or one whose registration was
  // lost to a throw mid-activate, would otherwise outlive the plugin.
  secretRegistry.withdrawAllForPlugin(pluginId);
  pluginSettings.clearSettingsListeners(pluginId);

  // Skipped when activate() never finished: a plugin's deactivate expects the
  // state activate builds, and calling it on a half-built plugin tends to
  // throw over the original error and hide it.
  const runDeactivate = options.runDeactivate ?? true;

  if (runDeactivate && typeof handle.module.deactivate === "function") {
    try {
      await handle.module.deactivate();
    } catch (error) {
      pluginLogger.error(`Plugin ${pluginId} deactivate() failed`, error, {
        operation: "plugin_deactivate",
      });
    }
  }
}
