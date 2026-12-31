/**
 * Whether a feature's plugin was off when the feature took over its row.
 *
 * A built-in feature is always on, but a plugin the admin had turned off, or
 * never installed, must not start doing things after an upgrade. seedPlugins
 * leaves a marker once, and the feature turns its own switch off and clears it.
 */

async function settings() {
  const { createCurrentSettingsRepository } =
    await import("../database/repositories/factory.js");
  return createCurrentSettingsRepository();
}

const markerKey = (id: string) => `builtin_plugin_was_off_${id}`;

export async function markPluginWasOff(id: string): Promise<void> {
  await (await settings()).set(markerKey(id), "true");
}

export async function pluginWasOff(id: string): Promise<boolean> {
  return (await (await settings()).get(markerKey(id))) === "true";
}

export async function clearPluginWasOff(id: string): Promise<void> {
  await (await settings()).delete(markerKey(id));
}
