import { pluginName } from "@/lib/plugin-i18n";
import { usePluginHostSections } from "@/settings/use-plugin-host-sections";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { featureSettings } from "@/lib/feature-settings";
import type { HostFormState } from "@/hosts/editor/use-host-form";

/** One tool a host can have on or off, kept in its feature's host settings. */
export interface ToolSwitch {
  pluginId: string;
  key: string;
  label: string;
  defaultOn: boolean;
}

// Short names and order for the built-in tools; others use their own name.
const TOOL_NAMES: Record<string, string> = {
  "ssh-terminal": "hostEditor.group.terminal",
  "file-manager": "hostEditor.group.files",
  docker: "hostEditor.group.docker",
  "host-metrics": "hostEditor.group.stats",
  tunnels: "hostEditor.group.tunnels",
};

const ORDER = Object.keys(TOOL_NAMES);

// Not something to open on a host, so its switch stays with its settings.
const NOT_TOOLS = new Set(["session-recording"]);

/** Every tool with an on and off switch for one host. */
export function useToolSwitches(): ToolSwitch[] {
  const { t } = useTranslation();
  const plugins = usePluginHostSections();
  return useMemo(() => {
    const list: ToolSwitch[] = [];
    for (const plugin of plugins) {
      const host = plugin.contributes?.settings?.host;
      if (!host || NOT_TOOLS.has(plugin.id)) continue;
      // Host Metrics keeps its switch as a plain field.
      const metrics =
        plugin.id === "host-metrics"
          ? host.fields.find((field) => field.key === "metricsEnabled")
          : undefined;
      const key = host.enableKey ?? metrics?.key;
      if (!key) continue;
      const name = TOOL_NAMES[plugin.id];
      list.push({
        pluginId: plugin.id,
        key,
        label: name ? t(name) : pluginName(t, plugin),
        defaultOn: host.enableKey
          ? host.enableDefault === true
          : metrics?.default !== false,
      });
    }
    const rank = (id: string) =>
      ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length;
    return list.sort((a, b) => rank(a.pluginId) - rank(b.pluginId));
  }, [plugins, t]);
}

/** Whether a tool is on for the host the form holds. */
export function toolOn(state: HostFormState, tool: ToolSwitch): boolean {
  const value = featureSettings(state.form, tool.pluginId)[tool.key];
  return value === undefined ? tool.defaultOn : value === true;
}

// Not something to open on a host, so its switch stays with its settings.
