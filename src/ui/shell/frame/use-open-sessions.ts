import type { Tab } from "@/types/ui-types";
import { useMemo } from "react";
import { useShell } from "@/shell/controller/shell-context";
import { sessionTabs } from "@/shell/frame/tab-places";

/** Open tabs no other row stands for, and grouped ones, with no tab bar. */
export function useOpenSessions(show: boolean): Tab[] {
  const hosts = useShell((shell) => shell.hosts);
  const tabs = useShell((shell) => ({
    list: shell.tabs.list,
    activeId: shell.tabs.activeId,
  }));
  return useMemo(() => {
    if (!show || hosts.loading) return [];
    const saved = new Set(hosts.list.map((host) => String(host.id)));
    const alone = new Set(
      sessionTabs(tabs.list, (id) => saved.has(id), tabs.activeId),
    );
    return tabs.list.filter(
      (tab) => !tab.parentSplitTabId && (tab.group || alone.has(tab)),
    );
  }, [show, hosts.loading, hosts.list, tabs.list, tabs.activeId]);
}
