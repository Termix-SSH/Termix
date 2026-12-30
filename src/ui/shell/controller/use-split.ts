import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  ColumnsIcon,
  RowsIcon,
  ScreenFullIcon,
  UndoIcon,
  XIcon,
} from "@/components/icons";
import type { TabHandle } from "@/app-api";
import { registerPaletteEntry } from "@/registry/palette-registry";
import {
  canJoinSplit,
  isSplitTab,
  summarizeSplits,
} from "@/shell/split/split-tabs";
import {
  canAddPane,
  findPane,
  listPanes,
  MAX_PANES,
  shownPanes,
} from "@/shell/split/split-tree";
import { setSplitDropHandler } from "@/shell/split/split-drag";
import {
  publishSplitTargets,
  setSplitOpener,
} from "@/shell/split/split-targets";
import { type TabShellCallbacks, useTabTypes } from "@/registry/tab-registry";
import { createSplitActions } from "./split-actions";
import type { TabsState } from "./use-tabs";
import type { ShellSplit } from "./types";

export function useSplit({
  tabsState,
  isMobile,
  paneEls,
  callbacks,
  resizeAllTerminals,
}: {
  tabsState: TabsState;
  isMobile: boolean;
  paneEls: Map<string, HTMLDivElement>;
  callbacks: TabShellCallbacks;
  resizeAllTerminals: () => number;
}) {
  const { t } = useTranslation();
  const tabTypes = useTabTypes();
  const { store, tabs, activeTabId, closeTab, openMultiInstanceTab } =
    tabsState;
  const { reconnectAllDisconnected } = tabsState;

  const actions = useMemo(
    () =>
      createSplitActions({
        store,
        t,
        tabActions: { closeTab, openMultiInstanceTab },
        callbacks,
        resizeAllTerminals,
      }),
    [store, t, closeTab, openMultiInstanceTab, callbacks, resizeAllTerminals],
  );

  useEffect(() => {
    const disposeOpener = setSplitOpener(actions.openInSplit);
    const disposeDrop = setSplitDropHandler(actions.drop);
    const activeIsSplit = () => {
      const { tabs, activeId } = store.get();
      return isSplitTab(tabs.find((tab) => tab.id === activeId));
    };
    const entries = [
      registerPaletteEntry({
        id: "core.reconnectDisconnected",
        titleKey: "nav.reconnectDisconnectedTerminals",
        icon: UndoIcon,
        keywords: ["reconnect", "disconnected", "ssh", "all", "network"],
        scope: "global",
        run: () => void reconnectAllDisconnected(),
      }),
      registerPaletteEntry({
        id: "core.split.right",
        titleKey: "splitScreen.splitRight",
        icon: ColumnsIcon,
        keywords: ["split", "pane"],
        scope: "global",
        run: () => actions.splitActive("right"),
      }),
      registerPaletteEntry({
        id: "core.split.down",
        titleKey: "splitScreen.splitDown",
        icon: RowsIcon,
        keywords: ["split", "pane"],
        scope: "global",
        run: () => actions.splitActive("bottom"),
      }),
      registerPaletteEntry({
        id: "core.split.zoom",
        titleKey: "splitScreen.zoom",
        icon: ScreenFullIcon,
        keywords: ["split", "pane"],
        scope: "global",
        when: activeIsSplit,
        run: () => void actions.zoomFocused(),
      }),
      registerPaletteEntry({
        id: "core.split.closePane",
        titleKey: "splitScreen.closePane",
        icon: XIcon,
        keywords: ["split", "pane"],
        scope: "global",
        when: activeIsSplit,
        run: () => actions.closeFocusedPane(),
      }),
    ];
    return () => {
      disposeOpener();
      disposeDrop();
      for (const dispose of entries) dispose();
    };
  }, [actions, store, reconnectAllDisconnected]);

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const activeSplit = isSplitTab(activeTab) ? activeTab : null;
  // The pane each on-screen tab sits in, for the active split only.
  const paneIdByTabId = useMemo(() => {
    const byTab = new Map<string, string>();
    if (!activeSplit) return byTab;
    for (const pane of shownPanes(activeSplit.split, isMobile)) {
      if (pane.tabId) byTab.set(pane.tabId, pane.id);
    }
    return byTab;
  }, [activeSplit, isMobile]);
  // Changes when panes appear, move or change tab, but not on a divider drag,
  // which fits the terminals itself once it ends.
  const splitShapeKey = activeSplit
    ? `${activeSplit.id}|${activeSplit.split.zoomedPaneId ?? ""}|${[
        ...paneIdByTabId.entries(),
      ].join(",")}|${listPanes(activeSplit.split.root).length}`
    : "";

  // Moving focus to a pane moves keyboard focus into its session, unless the
  // user is in a menu or already typing in that pane.
  const focusedPaneId = activeSplit?.split.focusedPaneId ?? null;
  const focusedPaneTabId = activeSplit
    ? (findPane(activeSplit.split, activeSplit.split.focusedPaneId)?.tabId ??
      null)
    : null;
  useEffect(() => {
    if (!focusedPaneId || !focusedPaneTabId) return;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      const focused = document.activeElement as HTMLElement | null;
      const paneEl = paneEls.get(focusedPaneId);
      if (focused && paneEl?.contains(focused)) return;
      if (
        focused?.closest?.(
          '[data-split-pane-header], [role="menu"], [role="dialog"]',
        )
      ) {
        return;
      }
      const tab = store.get().tabs.find((t) => t.id === focusedPaneTabId);
      const handle = tab?.terminalRef?.current as TabHandle | null | undefined;
      if (handle?.focus) {
        handle.focus();
        return;
      }
      // A session opened into the pane a moment ago may not have mounted yet.
      if (attempts++ < 10) timer = setTimeout(attempt, 100);
    };
    const frame = requestAnimationFrame(attempt);
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [focusedPaneId, focusedPaneTabId, paneEls, store]);

  useEffect(() => {
    publishSplitTargets({
      splits: summarizeSplits(tabs, MAX_PANES),
      canStartSplit: canJoinSplit(activeTab) && !activeTab?.parentSplitTabId,
    });
  }, [tabs, activeTab]);

  // Each part keeps its identity until it changes, so a shell component
  // that reads one does not redraw on an unrelated tab switch.
  const summaries = useMemo(() => summarizeSplits(tabs, MAX_PANES), [tabs]);
  const emptyPane = useMemo(
    () => ({
      ...actions.emptyPane,
      freeTabs: tabs.filter(
        (tab) => !tab.parentSplitTabId && canJoinSplit(tab),
      ),
      newTabOptions: tabTypes
        // Tabs that open from something else, like a guest or a shared link,
        // have nothing to show on their own.
        .filter(
          (def) =>
            def.multiInstance && !def.requiresHost && def.persistent !== false,
        )
        .map((def) => ({
          type: def.id,
          label: def.titleKey ? t(def.titleKey) : def.id,
          icon: def.icon,
        })),
    }),
    [actions, tabs, tabTypes, t],
  );
  const split = useMemo<ShellSplit>(
    () => ({
      active: activeSplit,
      paneIdByTabId,
      focusedPaneId,
      summaries,
      activeFull: activeSplit ? !canAddPane(activeSplit.split) : false,
      handleAction: actions.handleAction,
      viewActions: actions.viewActions,
      emptyPane,
      showTool: actions.showTool,
      aimFocusedPane: actions.aimFocusedPane,
    }),
    [activeSplit, paneIdByTabId, focusedPaneId, summaries, emptyPane, actions],
  );

  return { split, splitShapeKey, splitActions: actions };
}
