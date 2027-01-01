import { useMemo } from "react";
import type { Host, Tab } from "@/types/ui-types";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import { renderTabContent, useViewRegistrations } from "@/shell/tabUtils";
import { withShellHost } from "@/registry/shell-bridge";

interface HostTabEmbedProps {
  host: Host;
  type: string;
  label?: string;
  data?: Record<string, unknown>;
  isVisible?: boolean;
  shell: TabShellCallbacks;
}

/**
 * Draws a registered tab type inside another view, such as a host page, with
 * the same props the tab stage gives it. The embed has its own instance id, so
 * it never collides with the same tool opened as a normal tab.
 */
export function HostTabEmbed({
  host,
  type,
  label,
  data,
  isVisible = true,
  shell,
}: HostTabEmbedProps) {
  useViewRegistrations();
  const tab = useMemo<Tab>(
    () => ({
      id: `embed-${type}-${host.id}`,
      instanceId: `embed-${type}-${host.id}`,
      type,
      label: label ?? host.name ?? host.ip,
      // A plugin's host holds only its own settings; companions need all.
      host: withShellHost(host) ?? host,
      openedAt: Date.now(),
      data,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- label and data changes keep the tab
    [type, host],
  );
  return (
    <div className="h-full min-h-0 flex flex-col">
      {renderTabContent(tab, { shell, isVisible, isFocusedPane: isVisible })}
    </div>
  );
}
