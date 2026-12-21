import { usePluginId, useTabs } from "@/app-api";
/** Opens this plugin's page in Settings. */
export function useOpenSettingsPage() {
  const tabs = useTabs();
  const pluginId = usePluginId();
  return () =>
    tabs.openSingletonTab("settings", {
      data: { section: `plugin:${pluginId}` },
    });
}
