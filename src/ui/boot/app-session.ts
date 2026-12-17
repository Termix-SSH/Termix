import {
  getEmbeddedServerFailure,
  waitForEmbeddedPlugins,
} from "@/lib/embedded-server-status";
import {
  pluginsBooted,
  startPluginRuntime,
  stopPluginRuntime,
} from "@/plugin-host/loader";
import { settledPromise } from "@/plugin-host/plugin-store";
import { resetShellBridge } from "@/plugin-host/shell-bridge";
import { loadLook, refreshLook, resetLook } from "@/look/theme-choice";
import { preloadPermissions } from "@/hooks/use-permissions";
import { getUserPreferences } from "@/api/open-tabs-api";
import {
  forgetUiPreferences,
  getUiPreferences,
} from "@/api/ui-preferences-api";
import { invalidateHostsAndStatusCaches } from "@/lib/hosts-request-cache";
import { resetInstalledPluginsCache } from "@/hooks/use-installed-plugins";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import { forgetPluginUserSettings } from "@/api/plugins-api";
import { getSSHFolders } from "@/api/credentials-api";
import type { UiPreferences } from "@/types/ui-preferences";

export { getEmbeddedServerFailure };

/** Longest the loading screen waits for plugin frames to start. */
const BOOT_WAIT_MS = 15_000;
/** How often the open app checks again whether the plugins are listed. */
const LATE_PLUGINS_CHECK_MS = 2_000;
/** How many times the open app tries to read the look once they are. */
const LATE_LOOK_TRIES = 5;

/** The desktop app's local server exited for good while the app opened. */
export class EmbeddedServerGone extends Error {}

/** Bumped on logout, so work for an earlier session stops. */
let appSession = 0;

/**
 * The app opened before the local server had found its plugins, so the
 * plugin list and look it read have none of them. Reads both again once the
 * plugins are listed, which brings back the saved layout. Stops at logout or
 * when the server exits.
 */
async function refreshOnceListed(session: number): Promise<void> {
  for (;;) {
    if (session !== appSession) return;
    const state = await waitForEmbeddedPlugins(LATE_PLUGINS_CHECK_MS, true);
    if (session !== appSession || state === "failed") return;
    if (state === "listed") break;
  }
  for (let tries = 1; ; tries++) {
    if (session !== appSession) return;
    if ((await refreshLook()) || tries >= LATE_LOOK_TRIES) break;
    await new Promise((resolve) => setTimeout(resolve, LATE_PLUGINS_CHECK_MS));
  }
  if (session !== appSession) return;
  window.dispatchEvent(new Event("termix:plugins-changed"));
}

/**
 * Everything the shell needs before it shows, so nothing moves or pops in
 * right after the loading screen goes away. Rejects with EmbeddedServerGone
 * when the desktop app's local server exited before its plugins were listed.
 */
export async function loadApp(): Promise<UiPreferences | null> {
  // Warms the shared host cache so the sidebar fills as soon as it mounts.
  void getSSHHosts().catch(() => {});
  void getSSHFolders().catch(() => {});
  const listed = waitForEmbeddedPlugins().then((state) => {
    if (state === "failed") throw new EmbeddedServerGone();
    if (state === "pending") void refreshOnceListed(appSession);
  });
  const plugins = listed.then(() =>
    startPluginRuntime()
      .catch(() => {})
      .then(() => settledPromise())
      .then(() =>
        Promise.race([
          pluginsBooted(),
          new Promise((resolve) => setTimeout(resolve, BOOT_WAIT_MS)),
        ]),
      ),
  );
  const [, , , , preferences] = await Promise.all([
    plugins,
    preloadPermissions(),
    getUserPreferences().catch(() => undefined),
    listed.then(() => loadLook()),
    getUiPreferences().catch(() => null),
  ]);
  return preferences;
}

/** Drops what the signed-out user's plugins registered. */
export function endAppSession(): void {
  appSession += 1;
  void stopPluginRuntime();
  resetShellBridge();
  resetLook();
  // Lists read for the last user must not reach the next one.
  invalidateHostsAndStatusCaches();
  forgetUiPreferences();
  forgetPluginUserSettings();
  resetInstalledPluginsCache();
}
