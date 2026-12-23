/**
 * ctx.plugins: which plugins are installed and whether each runs, under
 * plugins:read. Ids and versions only, nothing operational.
 */

import type { PluginPlugins } from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { assertCapability } from "./permissions.js";

export async function listInstalledPlugins() {
  const { getPluginRuntime } = await import("./index.js");
  return getPluginRuntime()
    .loader.list()
    .map((plugin) => ({
      id: plugin.id,
      version: plugin.manifest.version,
      // A built-in feature reads as shipped, which plugins already know.
      source: plugin.source === "builtin" ? "bundled" : plugin.source,
      state: plugin.state,
    }));
}

export function createPluginPlugins(manifest: PluginManifest): PluginPlugins {
  return {
    list: async () => {
      await assertCapability(
        manifest.id,
        "plugins:read",
        manifest.capabilities,
      );
      return listInstalledPlugins();
    },
  };
}
