import * as React from "react";
import { useHosts, useTabs } from "@/app-api";
import { getTabType } from "@/registry/tab-registry";
import type { AlertItem } from "../../../types/alerts/types.js";

/**
 * How to open the page an alert is about, on its host when it has one. Null
 * when there is nothing to open, like a tool of a host that is gone.
 */
export function useAlertOpener(): (item: AlertItem) => (() => void) | null {
  const tabs = useTabs();
  const { hosts } = useHosts();
  return React.useCallback(
    (item) => {
      const tab = item.link?.tab;
      if (!tab) return null;
      const hostId = Number(item.context?.hostId);
      if (!hostId || getTabType(tab)?.singleton)
        return () => tabs.openSingletonTab(tab);
      const host = hosts.find((entry) => Number(entry.id) === hostId);
      return host ? () => tabs.openTab(host, tab) : null;
    },
    [tabs, hosts],
  );
}
