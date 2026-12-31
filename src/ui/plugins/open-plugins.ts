/** Asks the shell to open the Plugins tab. detail may name a plugin to show. */
export const OPEN_PLUGINS_EVENT = "termix:open-plugins";

/** Asks the shell to open Settings at a plugin's page; detail is the plugin id. */
export const OPEN_PLUGIN_SETTINGS_EVENT = "termix:open-plugin-settings";

export function openPluginSettings(pluginId: string): void {
  window.dispatchEvent(
    new CustomEvent(OPEN_PLUGIN_SETTINGS_EVENT, { detail: pluginId }),
  );
}

let pendingDetail: string | null = null;

/** Opens the Plugins page at one plugin's details. */
export function openPluginDetail(pluginId: string): void {
  pendingDetail = pluginId;
  window.dispatchEvent(
    new CustomEvent(OPEN_PLUGINS_EVENT, { detail: pluginId }),
  );
}

/** The plugin a page that just opened should show, once. */
export function takePendingPluginDetail(): string | null {
  const id = pendingDetail;
  pendingDetail = null;
  return id;
}
