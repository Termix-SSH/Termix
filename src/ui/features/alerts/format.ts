import * as React from "react";
import { useTranslation } from "@/app-api";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { pluginName } from "@/lib/plugin-i18n";
import { ANNOUNCEMENT_SOURCE } from "../../../types/alerts/types.js";

/** Names where an alert came from the way the rest of the app does. */
export function useSourceLabel(): (source: string) => string {
  const { t } = useTranslation();
  const plugins = useInstalledPlugins();
  return React.useCallback(
    (source) => {
      if (source === ANNOUNCEMENT_SOURCE) return t("inbox.sourceTermix");
      const plugin = plugins.find((entry) => entry.id === source);
      if (plugin) return pluginName(t, plugin);
      const words = source.replaceAll("-", " ");
      return words.charAt(0).toUpperCase() + words.slice(1);
    },
    [t, plugins],
  );
}
