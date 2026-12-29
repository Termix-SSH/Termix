import { loadedPlugins } from "../plugins/loaded.js";
import type { PluginManifest } from "../plugins/manifest.js";

export type HostPluginSettings = Record<string, Record<string, unknown>>;

/**
 * Enabled plugins that declare host-scope settings, with their manifests. One
 * that is still starting counts: it may read its hosts' settings right there.
 */
export function hostSettingsPlugins(): PluginManifest[] {
  return loadedPlugins()
    .list()
    .filter(({ state }) => state === "active" || state === "activating")
    .map((plugin) => plugin.manifest)
    .filter(
      (manifest): manifest is PluginManifest =>
        !!manifest && !!manifest.contributes?.settings?.host,
    );
}
