import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShell } from "@/shell/controller/shell-context";
import { createShellStore } from "@/shell/controller/shell-store";
import type { Tab } from "@/types/ui-types";
import type { LayoutSettings } from "@/types/layout-settings";
import { hasTabCloseGuard } from "../tab-close-guards";
import { frontTab } from "./open-page";
import { HostRowFrameContext, type HostRowFrame } from "./host-row-frame";
import { tabsByHost } from "./tabs-by-host";

/**
 * Keeps the host rows told which hosts are open. Only this redraws on a tab
 * switch; the rows below redraw when their own host changes.
 */
export function HostRowFrameProvider({
  layout,
  searchHostId,
  onNavigate,
  children,
}: {
  layout: LayoutSettings;
  searchHostId?: string;
  onNavigate: () => void;
  children: React.ReactNode;
}) {
  const tabs = useShell((shell) => ({
    list: shell.tabs.list,
    activeId: shell.tabs.activeId,
    setActive: shell.tabs.setActive,
    close: shell.tabs.close,
  }));
  const active = frontTab(tabs.list, tabs.activeId);
  const last = useRef(new Map<string, string>());
  useEffect(() => {
    if (active?.host) last.current.set(active.host.id, active.id);
  }, [active]);
  // The tree is the tab list, so the host in front is never left folded away.
  const frontHostId = active?.host?.id;
  useEffect(() => {
    if (frontHostId)
      window.dispatchEvent(
        new CustomEvent("hosts:reveal", { detail: String(frontHostId) }),
      );
  }, [frontHostId]);
  const openByHost = useMemo(() => tabsByHost(tabs.list), [tabs.list]);
  // Rows keep the functions from the frame they last drew, so read the latest.
  const latest = useRef({ openByHost, tabs, onNavigate });
  latest.current = { openByHost, tabs, onNavigate };
  const [actions] = useState(() => ({
    openCount: (hostId: string) =>
      latest.current.openByHost.get(hostId)?.length ?? 0,
    activate: (hostId: string) => {
      const group: Tab[] | undefined = latest.current.openByHost.get(hostId);
      const tab =
        group?.find((tab) => tab.id === last.current.get(hostId)) ?? group?.[0];
      if (!tab) return false;
      latest.current.tabs.setActive(tab.id);
      latest.current.onNavigate();
      return true;
    },
    close: async (hostId: string) => {
      for (const tab of latest.current.openByHost.get(hostId) ?? []) {
        if (hasTabCloseGuard(tab.id)) latest.current.onNavigate();
        await latest.current.tabs.close(tab.id);
      }
    },
  }));
  const frame: HostRowFrame = {
    ...actions,
    searchHostId,
    frontHostId,
    showClose: layout.tabBar === "off",
    openInTree: layout.openInTree,
    osLogos: layout.osLogos,
    pluginBadges: layout.pluginBadges,
    menuButton: layout.hostMenuButton,
  };
  const [store] = useState(() => createShellStore(frame));
  useLayoutEffect(() => store.set(frame));
  return (
    <HostRowFrameContext.Provider value={store}>
      {children}
    </HostRowFrameContext.Provider>
  );
}
