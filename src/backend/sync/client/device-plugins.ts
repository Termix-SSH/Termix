/**
 * Plugins a linked desktop turned off for itself. The server keeps running
 * them and still decides everything else about them; sync only stops turning
 * them back on here. Kept on this desktop, never synced.
 */

import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";

const KEY = "sync_device_plugins_off";

async function settings() {
  const { createCurrentSettingsRepository } =
    await import("../../database/repositories/factory.js");
  return createCurrentSettingsRepository();
}

export async function listDeviceOffPlugins(): Promise<Set<string>> {
  try {
    const raw = await (await settings()).get(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

export async function isDeviceOffPlugin(pluginId: string): Promise<boolean> {
  return (await listDeviceOffPlugins()).has(pluginId);
}

export async function setDeviceOffPlugins(
  pluginIds: string[],
  off: boolean,
): Promise<void> {
  const current = await listDeviceOffPlugins();
  for (const id of pluginIds) {
    if (off) current.add(id);
    else current.delete(id);
  }
  await (await settings()).set(KEY, JSON.stringify([...current].sort()));
}

/** The link itself runs on the plugin that provides sync, so it stays on. */
export function mayTurnOffOnDevice(manifest: PluginManifest): boolean {
  return !manifest.capabilities.includes("sync:provide");
}
