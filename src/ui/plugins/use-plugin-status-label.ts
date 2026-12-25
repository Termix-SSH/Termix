import { useTranslation } from "react-i18next";
import type { PluginEntry } from "./plugin-model";

/** What a plugin is doing now, in words. */
export function usePluginStatusLabel() {
  const { t } = useTranslation();
  return (plugin: PluginEntry): string => {
    if (plugin.status === "notRunning")
      return t("plugins.manager.groups.notRunning");
    if (plugin.pinnedVersion && plugin.status === "running")
      return t("plugins.manager.pinnedTo", { version: plugin.pinnedVersion });
    return t(`plugins.manager.status.${plugin.status ?? "disabled"}`);
  };
}
