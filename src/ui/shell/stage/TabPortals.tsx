import { StatusTabContext } from "@/shell/frame/tool-status-outlet";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { setPageTitle } from "@/lib/page-title";
import { tabLabel } from "@/shell/split/tab-label";
import { getTabType } from "@/registry/tab-registry";
import { renderTabContent, useViewRegistrations } from "@/shell/tabUtils";
import type { Tab } from "@/types/ui-types";
import { useTabStageStore, useShell } from "@/shell/controller/shell-context";

const ownBackground = (tab: Tab) => !!getTabType(tab.type)?.ownBackground;

/**
 * Renders every open tab into its own stable node. Core mounts this outside
 * the layout, so a layout that moves, hides or crashes never remounts a tab;
 * a TabStage only decides where the nodes sit.
 */
export function TabPortals() {
  const shell = useShell((shell) => ({
    list: shell.tabs.list,
    activeId: shell.tabs.activeId,
    targetTerminal: shell.tabs.targetTerminal,
    close: shell.tabs.close,
    paneIdByTabId: shell.split.paneIdByTabId,
    focusedPaneId: shell.split.focusedPaneId,
    callbacks: shell.callbacks,
  }));
  const store = useTabStageStore();
  useViewRegistrations();
  // Pane elements and the stage's container come and go with the layout.
  useSyncExternalStore(store.subscribe, store.version, store.version);
  const {
    list: tabs,
    activeId,
    targetTerminal,
    paneIdByTabId,
    focusedPaneId,
  } = shell;

  // useLayoutEffect (not useEffect) so visibility/display are corrected before
  // the browser paints, otherwise the previous tab's node can flash on screen
  // for a frame while still visible.
  useLayoutEffect(() => {
    store.place(tabs, activeId, paneIdByTabId, ownBackground);
  });

  const active = tabs.find((tab) => tab.id === activeId);
  const title = active ? tabLabel(active) : "";
  useEffect(() => {
    setPageTitle(title);
    return () => setPageTitle("");
  }, [title]);

  return (
    <>
      {store.portalOrder(tabs).map((tab) => {
        const paneId = paneIdByTabId.get(tab.id);
        const inPane = !!paneId;
        const activeInline = !inPane && tab.id === activeId;
        const isFocusedPane = inPane ? paneId === focusedPaneId : activeInline;
        return createPortal(
          <SurfaceScope
            kind="tab"
            className="h-full w-full"
            onClose={
              tab.id === "dashboard" ? undefined : () => shell.close(tab.id)
            }
          >
            <StatusTabContext.Provider value={tab.id}>
              {/* Every page has a heading to jump to, even a terminal. */}
              <h1 className="sr-only">{tabLabel(tab)}</h1>
              {renderTabContent(tab, {
                shell: shell.callbacks,
                panelTargetTab: targetTerminal,
                isVisible: inPane || activeInline,
                isFocusedPane,
                inSplit: inPane,
              })}
            </StatusTabContext.Provider>
          </SurfaceScope>,
          store.getNode(tab.id, ownBackground(tab)),
          tab.id,
        );
      })}
    </>
  );
}
