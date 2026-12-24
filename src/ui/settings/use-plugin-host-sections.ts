import type { PluginSummary } from "@/api/plugins-api";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { useMemo } from "react";
import { hasVisibleFields } from "@/settings/settings-fields-util";

/** Enabled plugins declaring host-scope settings. */
export function usePluginHostSections(): PluginSummary[] {
  const plugins = useInstalledPlugins();

  return useMemo(
    () =>
      plugins.filter((plugin) => {
        if (!plugin.enabled) return false;
        const host = plugin.contributes?.settings?.host;
        return !!host && (hasVisibleFields(host.fields) || !!host.enableKey);
      }),
    [plugins],
  );
}
