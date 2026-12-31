/**
 * The registry timer: refreshes the store's download counts and applies
 * plugin updates for plugins with auto-update on. An update that asks for a
 * new capability is never applied here; admins get an alert and review it in
 * the Plugins tab. They also get one when a new version does not start. Nothing is ever installed from here.
 */

import { pluginLogger } from "../logging/logger.js";
import { coreTimers } from "../schedule/timers.js";
import { loadedPlugins } from "./loaded.js";

const FIRST_CHECK_MS = 2 * 60_000;
const CHECK_EVERY_MS = 6 * 60 * 60_000;

export async function runPluginAutoUpdate(): Promise<void> {
  if (
    !loadedPlugins()
      .list()
      .some((plugin) => plugin.source !== "builtin")
  )
    return;
  const { syncDownloadCounts } = await import("./download-counts.js");
  await syncDownloadCounts();

  const { isLinkedDesktop, updateAllPlugins } = await import("./manage.js");
  if (await isLinkedDesktop()) return;

  const result = await updateAllPlugins({ userId: null, onlyAutoUpdate: true });

  for (const done of result.updated) {
    pluginLogger.info(`Auto-updated plugin ${done.id} to ${done.version}`, {
      operation: "plugin_auto_update",
    });
  }
  for (const failed of result.failed) {
    pluginLogger.warn(`Auto-update of ${failed.id} failed: ${failed.error}`, {
      operation: "plugin_auto_update",
    });
  }
  const stopped = result.failed.filter((failed) => failed.version);
  if (result.needsReview.length === 0 && stopped.length === 0) return;

  const { sendCoreAlert } = await import("../notify/core-notify.js");
  for (const entry of stopped) {
    await sendCoreAlert({
      title: "A plugin stopped after an update",
      body: `${entry.id} ${entry.version} was installed on its own and does not start: ${entry.error}. Pick an older version of it in Plugins, or turn off its automatic updates.`,
      severity: "warning",
      category: "termix.plugin-update",
      dedupeKey: `plugin-update-failed:${entry.id}:${entry.version}`,
      audience: "admins",
    });
  }
  for (const entry of result.needsReview) {
    await sendCoreAlert({
      title: `A plugin update needs review`,
      body: `The new version of ${entry.id} asks for more access, so it was not installed on its own. Review it in Plugins.`,
      severity: "info",
      category: "termix.plugin-update",
      dedupeKey: `plugin-review:${entry.id}:${entry.capabilities.join(",")}`,
      audience: "admins",
    });
  }
}

export function startPluginAutoUpdate(): void {
  coreTimers.every(CHECK_EVERY_MS, runPluginAutoUpdate, {
    id: "plugin_auto_update",
    firstAfterMs: FIRST_CHECK_MS,
  });
}
