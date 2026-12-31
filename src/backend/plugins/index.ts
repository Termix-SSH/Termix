/**
 * Starts the plugin runtime at boot. The pieces it runs sit in runtime.ts (the
 * loader), activation.ts (rows, grants, permissions) and manage.ts.
 */

import { pluginLogger } from "../logging/logger.js";
import type { FeatureStarter } from "./loader.js";
import type { LoadedPlugin } from "./loaded.js";
import { startablePluginIds } from "./boot-state.js";
import { safeModeOn, safeModePluginIds } from "./safe-mode.js";
import { getErrorMessage } from "../utils/error-message.js";
import {
  getPluginRuntime,
  noteStartup,
  noteStartupDone,
  persistRuntimeState,
  setFeatureStarter,
} from "./runtime.js";
import {
  activatePlugin,
  deactivatePlugin,
  registerPluginPermissions,
  seedPlugins,
  syncCapabilityGrants,
} from "./activation.js";

/**
 * Loads every plugin on disk and activates the ones marked enabled, in
 * dependency order. Called once from the backend start-up sequence.
 * `onListed` runs once every plugin on disk has its record and the ones to
 * start are picked, before they activate.
 */
export async function initializePlugins(
  options: {
    freshInstall?: boolean;
    onListed?: () => void;
    /** Starts a feature built into core. */
    startFeature?: FeatureStarter;
  } = {},
): Promise<LoadedPlugin[]> {
  if (options.startFeature) setFeatureStarter(options.startFeature);
  const { loader: pluginLoader } = getPluginRuntime();

  const { applyStoredPluginChoices } = await import("./manage.js");
  await applyStoredPluginChoices(pluginLoader);

  const { loadStoredRevocations } = await import("./revocations.js");
  await loadStoredRevocations();

  const loaded = await pluginLoader.loadAll();
  try {
    const { decideOldPlugins } =
      await import("../upgrade/old-plugins/decide.js");
    await decideOldPlugins(loaded, { freshInstall: options.freshInstall });
  } catch (error) {
    pluginLogger.warn("Could not sort out the plugins from before the update", {
      operation: "old_plugins_decide",
      error: getErrorMessage(error),
    });
  }
  if (loaded.length === 0) {
    noteStartupDone();
    return [];
  }

  await seedPlugins(loaded, options.freshInstall === true);
  await syncCapabilityGrants(loaded);
  const { noteSignerChanges } = await import("./signers.js");
  await noteSignerChanges(loaded);

  const { createCurrentPluginRepository } =
    await import("../database/repositories/factory.js");
  const records = await createCurrentPluginRepository().listAll();
  const enabled = startablePluginIds(records);

  const safe = safeModeOn() ? safeModePluginIds(loaded) : null;
  if (safe) {
    pluginLogger.warn(
      "Safe mode is on (TERMIX_SAFE_MODE). No plugin starts, only what is built into Termix",
      { operation: "plugin_init" },
    );
  }

  const candidates = loaded
    .filter((plugin) => enabled.has(plugin.id))
    .filter((plugin) => !safe || safe.has(plugin.id))
    .map((plugin) => plugin.id);

  for (const pluginId of candidates) {
    const plugin = pluginLoader.get(pluginId);
    if (plugin) await registerPluginPermissions(plugin);
  }

  noteStartup(candidates);
  options.onListed?.();
  let result: Awaited<ReturnType<typeof pluginLoader.activateAll>>;
  try {
    result = await pluginLoader.activateAll(candidates);
  } finally {
    noteStartupDone();
  }
  await persistRuntimeState(loaded);

  if (result.blocked.size > 0 || result.failed.size > 0) {
    pluginLogger.warn(
      `${result.blocked.size} plugin(s) blocked, ${result.failed.size} failed to activate`,
      { operation: "plugin_init" },
    );
  }

  return loaded;
}

/** Switches a plugin on or off and records it, the same as the admin route. */
export async function setPluginEnabled(
  pluginId: string,
  enabled: boolean,
): Promise<void> {
  const { createCurrentPluginRepository } =
    await import("../database/repositories/factory.js");
  await createCurrentPluginRepository().update(pluginId, {
    state: enabled ? "enabled" : "disabled",
    lastError: null,
  });
  if (enabled) {
    await activatePlugin(pluginId);
    // A linked desktop turns plugins on as it copies them from its server.
    const { retryBlockedDependents } = await import("./manage.js");
    await retryBlockedDependents(pluginId);
  } else {
    await deactivatePlugin(pluginId);
  }
}
