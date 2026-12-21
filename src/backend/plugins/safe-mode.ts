import type { PluginManifest } from "./manifest.js";

/** TERMIX_SAFE_MODE=1 starts no plugins, only what is built into core. */
export function safeModeOn(): boolean {
  const value = process.env.TERMIX_SAFE_MODE?.trim().toLowerCase();
  return value === "1" || value === "true";
}

type SafeModePlugin = { id: string; manifest: PluginManifest; source?: string };

/** Features built into core, plus anything they need to start. */
export function safeModePluginIds(plugins: SafeModePlugin[]): Set<string> {
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const allowed = new Set<string>();
  const add = (id: string) => {
    const plugin = byId.get(id);
    if (!plugin || allowed.has(id)) return;
    allowed.add(id);
    for (const dependency of Object.keys(plugin.manifest.dependencies ?? {})) {
      add(dependency);
    }
  };
  for (const plugin of plugins) {
    if (plugin.source === "builtin") {
      add(plugin.id);
    }
  }
  return allowed;
}

/** Whether a plugin may run now. Always true outside safe mode. */
export function mayRunInSafeMode(
  pluginId: string,
  plugins: SafeModePlugin[],
): boolean {
  return !safeModeOn() || safeModePluginIds(plugins).has(pluginId);
}
