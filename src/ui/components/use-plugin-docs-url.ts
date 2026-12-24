import { usePluginStore } from "@/plugin-host/plugin-store";
import { pluginDocsPage } from "../../backend/plugins/sdk/manifest";

/** A plugin's docs link from its manifest, or null when it has none. */
export function usePluginDocsUrl(
  pluginId: string | null | undefined,
  page?: string,
  anchor?: string,
): string | null {
  const { records } = usePluginStore();
  const base = pluginId ? records.get(pluginId)?.summary.docs : undefined;
  return base ? pluginDocsPage(base, page, anchor) : null;
}
