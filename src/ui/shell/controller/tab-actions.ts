import type { MutableRefObject } from "react";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import type { TabHandle } from "@/app-api";
import type { Host, Tab } from "@/types/ui-types";
import {
  deleteOpenTab,
  getActiveSessions,
  patchOpenTab,
} from "@/api/open-tabs-api";
import type { ConfirmOptions } from "@/components/surface/surface-hooks";
import { createId } from "@/lib/create-id";
import {
  getTabType,
  isPersistentTabType,
  isSessionTabType,
} from "@/registry/tab-registry";
import {
  rememberClosedTab,
  takeClosedTab,
  type ClosedTab,
} from "@/shell/closed-tabs";
import { openPopout, popoutTarget, type PopoutTarget } from "@/shell/popout";
import { reconnectDisconnectedTabs } from "@/shell/reconnect-tabs";
import { isSplitTab } from "@/shell/split/split-tabs";
import { canCloseTab } from "@/shell/tab-close-guards";
import { setGroupFolded } from "@/shell/tab-groups";
import { createOpenActions } from "./tab-open-actions";
import {
  dashboardTab,
  HOME_ID,
  workingTabId,
  type TabsStore,
} from "./tabs-state";

/**
 * Everything that can be done to the tabs. The functions read the store, so
 * they stay the same across renders and always see the tabs as they are now.
 */
export function createTabActions({
  store,
  t,
  hostsRef,
  confirmRef,
  onRetry,
}: {
  store: TabsStore;
  t: TFunction;
  hostsRef: MutableRefObject<Host[]>;
  confirmRef: MutableRefObject<
    ((options: ConfirmOptions) => Promise<boolean>) | null
  >;
  onRetry: (tabId: string) => void;
}) {
  const opening = createOpenActions(store, t, onRetry);
  const { openTab, openMultiInstanceTab, openSingletonTab } = opening;
  const find = (id: string) => store.get().tabs.find((tab) => tab.id === id);
  const remove = (id: string) =>
    store.dispatch({
      type: "close",
      id,
      home: dashboardTab(t("nav.dashboard")),
    });

  function handleFor(id: string) {
    return find(id)?.terminalRef?.current as TabHandle | null | undefined;
  }

  /** Puts a tab in a group, or takes it out with null. */
  function setTabGroup(id: string, group: string | null): void {
    store.dispatch({ type: "group", id, group });
    // A group just chosen is one to look into.
    if (group) setGroupFolded(group, false);
  }

  function doCloseTab(id: string): void {
    const tab = find(id);
    if (!tab) return;
    // Asked before the shell is told to end.
    const handle = tab.terminalRef?.current as
      { shellFolder?: () => string | null } | null | undefined;
    rememberClosedTab(tab, {
      savedHost: (hostId) => hostsRef.current.some((h) => h.id === hostId),
      folder: handle?.shellFolder?.(),
    });
    try {
      tab.terminalRef?.current?.disconnect?.();
    } catch (error) {
      console.error("Could not disconnect the closing tab", error);
    }
    if (tab.instanceId && isPersistentTabType(tab.type)) {
      deleteOpenTab(tab.instanceId).catch(() => {});
    }
    remove(id);
  }

  /** Asks about a live session when the user wants to be asked. */
  async function confirmedClose(tab: Tab): Promise<boolean> {
    if (localStorage.getItem("confirmTabClose") !== "true") return true;
    if (!isSessionTabType(tab.type)) return true;
    if ((await tab.terminalRef?.current?.isConnected?.()) !== true) return true;
    const ask = confirmRef.current;
    if (!ask) return true;
    const host =
      tab.customLabel || tab.label || tab.host?.name || String(tab.id);
    return ask({
      title: t("nav.confirmCloseHost", { host }),
      confirmLabel: t("nav.close"),
    });
  }

  async function closeTab(id: string): Promise<void> {
    const tab = find(id);
    const guard = tab?.terminalRef?.current?.confirmClose;
    if (guard && !(await guard())) return;
    if (!(await canCloseTab(id, confirmRef.current ?? undefined))) return;
    if (tab && !(await confirmedClose(tab))) return;
    doCloseTab(id);
  }

  /**
   * In a split, closing acts on the focused pane: its session, or the pane
   * itself once it is empty.
   */
  function closeActiveTab(): void {
    const { activeId } = store.get();
    const active = find(activeId);
    if (!isSplitTab(active)) {
      if (activeId !== HOME_ID) void closeTab(activeId);
      return;
    }
    const tabId = workingTabId(store.get());
    if (tabId) void closeTab(tabId);
    else {
      const paneId = active.split.focusedPaneId;
      store.dispatch({ type: "closePane", splitTabId: activeId, paneId });
    }
  }

  function renameTab(id: string, label: string): void {
    store.dispatch({ type: "rename", id, label });
    const tab = find(id);
    if (tab?.instanceId && isPersistentTabType(tab.type)) {
      patchOpenTab(tab.instanceId, { label }).catch(() => {});
    }
  }

  function refreshTab(id: string): void {
    const handle = find(id)?.terminalRef?.current;
    if (!handle) return;
    // Session tabs expose one or the other on their handle.
    if (handle.reconnect) handle.reconnect();
    else handle.refresh?.();
  }

  /** Puts a tab back that was moved into its own window. */
  async function takeBack(tab: Tab, target: PopoutTarget): Promise<void> {
    const host = hostsRef.current.find((h) => h.id === String(target.hostId));
    if (!host) {
      toast.error(t("nav.closedHostGone", { name: tab.label }));
      return;
    }
    // The other window may have reconnected into a new session.
    const live = (await getActiveSessions().catch(() => [])).find(
      (s) => s.tabInstanceId === target.instanceId,
    );
    const id = openTab(
      host,
      tab.type,
      {
        instanceId: target.instanceId,
        restoredSessionId: live?.sessionId ?? target.sessionId,
        savedLabel: tab.customLabel,
        group: tab.group,
      },
      { label: tab.label },
    );
    // Moves it back next to the rest of its group.
    if (tab.group) setTabGroup(id, tab.group);
  }

  /**
   * Moves a terminal into its own window. The tab leaves this one without
   * ending the session, and comes back when that window closes.
   */
  function moveToWindow(id: string): void {
    const tab = find(id);
    const target = tab && popoutTarget(tab);
    if (!tab || !target) return;
    const closed = (ended: boolean) => {
      if (!ended) return void takeBack(tab, target);
      deleteOpenTab(target.instanceId).catch(() => {});
    };
    if (!openPopout(target, closed)) {
      toast.error(t("nav.popupBlocked"));
      return;
    }
    remove(id);
  }

  async function reopenHostTab(
    entry: ClosedTab,
    host: Host,
    data: Record<string, unknown>,
  ): Promise<string> {
    const live = isSessionTabType(entry.type)
      ? (await getActiveSessions().catch(() => [])).find(
          (s) => s.tabInstanceId === entry.instanceId && !s.isConnected,
        )
      : undefined;
    if (!live && entry.folder) data.initialPath = entry.folder;
    const numbered = entry.label.replace(/ \(\d+\)$/, "") === host.name;
    return openTab(
      host,
      entry.type,
      {
        instanceId: live ? entry.instanceId : createId(),
        restoredSessionId: live?.sessionId ?? null,
        savedLabel: entry.customLabel,
      },
      {
        data: Object.keys(data).length ? data : undefined,
        label: numbered ? undefined : entry.label,
      },
    );
  }

  function reopenHostlessTab(
    entry: ClosedTab,
    data: Record<string, unknown>,
  ): string | undefined {
    const kept = Object.keys(data).length ? data : undefined;
    if (getTabType(entry.type)?.multiInstance) {
      return openMultiInstanceTab(entry.type, {
        data: kept,
        label: entry.customLabel,
      });
    }
    return openSingletonTab(
      entry.type,
      undefined,
      undefined,
      kept,
      entry.label,
    );
  }

  /**
   * Brings a closed tab back, the newest one when no id is given. A session
   * the server still holds is taken back; else a new one opens in the folder
   * the shell was in.
   */
  async function reopenClosedTab(entryId?: string): Promise<void> {
    const entry = takeClosedTab(entryId);
    if (!entry) return;
    const host = entry.hostId
      ? hostsRef.current.find((h) => h.id === entry.hostId)
      : undefined;
    if (entry.hostId && !host) {
      toast.error(t("nav.closedHostGone", { name: entry.label }));
      return;
    }
    const data: Record<string, unknown> = { ...entry.data };
    delete data.attachSessionId;
    const tabId = host
      ? await reopenHostTab(entry, host, data)
      : reopenHostlessTab(entry, data);
    if (tabId && entry.group) setTabGroup(tabId, entry.group);
  }

  async function reconnectAllDisconnected(): Promise<void> {
    const { reconnected, failed } = await reconnectDisconnectedTabs(
      store.get().tabs,
    );
    if (reconnected || !failed) {
      toast(
        t(
          reconnected
            ? "nav.reconnectingTerminals"
            : "nav.noDisconnectedTerminals",
          { count: reconnected },
        ),
      );
    }
    if (failed) {
      toast.error(t("nav.reconnectTerminalsFailed", { count: failed }));
    }
  }

  return {
    ...opening,
    handleFor,
    setTabGroup,
    doCloseTab,
    closeTab,
    closeActiveTab,
    renameTab,
    refreshTab,
    moveToWindow,
    reopenClosed: (entryId?: string) => void reopenClosedTab(entryId),
    reconnectAllDisconnected,
    setActiveTabId: (id: string) => store.dispatch({ type: "activate", id }),
    reorderTopLevelTabs: (tabs: Tab[]) =>
      store.dispatch({ type: "move", order: tabs.map((tab) => tab.id) }),
  };
}

export type TabActions = ReturnType<typeof createTabActions>;
