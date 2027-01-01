import { useEffect, useRef, useState } from "react";
import type { Host, Tab, TabType } from "@/types/ui-types";
import {
  deleteOpenTab,
  getActiveSessions,
  getOpenTabs,
  patchOpenTab,
  type ActiveSessionInfo,
  type OpenTabRecord,
  type UserPreferences,
} from "@/api/open-tabs-api";
import { notifyShellReady, notifyTabsChanged } from "@/registry/shell-bridge";
import {
  canRestoreTabType,
  isPersistentTabType,
  isSessionTabType,
} from "@/registry/tab-registry";
import { serializeSplitTabs } from "@/shell/split/split-tabs";
import { customName, sessionRef } from "./tab-open-actions";
import { workingTabId, type TabsStore } from "./tabs-state";

const SPLITS_KEY = "termix_splitTabs";
/** The tab that was in front in this browser, as its instance id. */
const FRONT_KEY = "termix_frontTab";

/** Where a saved tab sits: its number and group. */
const placeOf = (order: number, group: string | null | undefined) =>
  `${order} ${group ?? ""}`;

function savedSplits(): unknown[] {
  try {
    const saved = JSON.parse(
      localStorage.getItem(SPLITS_KEY) ?? "[]",
    ) as unknown;
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/** The saved tabs that can be shown again, as tabs. */
function tabsFromRecords(
  records: OpenTabRecord[],
  hosts: Host[],
  sessions: Map<string | null | undefined, ActiveSessionInfo>,
): Tab[] {
  const restoredAt = Date.now();
  return records.flatMap((saved, index) => {
    const host = saved.hostId
      ? hosts.find((h) => h.id === String(saved.hostId))
      : undefined;
    if (!canRestoreTabType(saved.tabType, host)) return [];
    const type = saved.tabType as TabType;
    return {
      // Singleton tabs use their type as the stable ID; host-bound tabs get a
      // unique ID. Saved tabs can share a tabOrder (new ones are saved as 0
      // until the order sync runs), so the index is used.
      id: host ? `${host.name}-${type}-${restoredAt}-${index}` : saved.id,
      instanceId: saved.id,
      type,
      label: saved.label,
      customLabel: host ? customName(saved.label, host.name) : undefined,
      host,
      openedAt: new Date(saved.createdAt).getTime(),
      restoredSessionId:
        sessions.get(saved.id)?.sessionId ?? saved.backendSessionId ?? null,
      group: saved.tabGroup ?? undefined,
      terminalRef: sessionRef(type),
    };
  });
}

/**
 * Brings the saved tabs back on load and keeps the server and this browser up
 * to date with what is open.
 */
export function useTabPersistence({
  store,
  tabs,
  splitsRestored,
  hosts,
  hostsLoaded,
  userPrefs,
  userPrefsLoaded,
  pluginsSettled,
  layoutDeps,
}: {
  store: TabsStore;
  tabs: Tab[];
  splitsRestored: boolean;
  hosts: Host[];
  hostsLoaded: boolean;
  userPrefs: UserPreferences;
  userPrefsLoaded: boolean;
  pluginsSettled: boolean;
  /** Region state whose change also counts as a layout change for plugins. */
  layoutDeps: unknown[];
}) {
  // Flips to true once the initial DB read (restore or skip) is done. Sync
  // must not fire before this.
  const [tabsReady, setTabsReady] = useState(false);
  const [backgroundTabRecords, setBackgroundTabRecords] = useState<
    OpenTabRecord[]
  >([]);
  const restoreAttemptedRef = useRef(false);
  const restoredRef = useRef(false);
  // What was last saved per tab, so a change sends only the tabs it moved.
  const savedPlaces = useRef(new Map<string, string>());

  // On load: always read saved tabs from the DB so background sessions are
  // kept across refreshes. With reopenTabsOnLogin they also come back as tabs.
  useEffect(() => {
    // Waits for plugins too, so a plugin's saved tabs come back as themselves.
    if (!hostsLoaded || !userPrefsLoaded || !pluginsSettled) return;
    if (restoreAttemptedRef.current) return;
    restoreAttemptedRef.current = true;

    async function loadSavedTabs() {
      try {
        const [savedTabs, activeSessions] = await Promise.all([
          getOpenTabs(),
          getActiveSessions(),
        ]);
        if (!Array.isArray(savedTabs) || savedTabs.length === 0) return;
        const sessions = new Map(
          (Array.isArray(activeSessions) ? activeSessions : [])
            .filter((s) => s.tabInstanceId != null)
            .map((s) => [s.tabInstanceId, s]),
        );

        if (userPrefs.reopenTabsOnLogin) {
          // What was opened while this page still loaded stays in front.
          const { tabs: now, activeId } = store.get();
          const open = new Set(now.map((tab) => tab.instanceId));
          const early = now.some((tab) => isPersistentTabType(tab.type));
          const restored = tabsFromRecords(
            savedTabs.filter((saved) => !open.has(saved.id)),
            hosts,
            sessions,
          );
          if (restored.length === 0) return;
          for (const { id, tabOrder, tabGroup } of savedTabs)
            savedPlaces.current.set(id, placeOf(tabOrder, tabGroup));
          const front = localStorage.getItem(FRONT_KEY);
          store.dispatch({
            type: "restore",
            tabs: restored,
            front: early
              ? activeId
              : [...now, ...restored].find((tab) => tab.instanceId === front)
                  ?.id,
          });
          restoredRef.current = true;
          return;
        }
        // Keep the sessions still running on the server to reopen. The rest
        // can never come back, so forget them or they pile up per reload.
        const open = new Set(store.get().tabs.map((tab) => tab.instanceId));
        const running: OpenTabRecord[] = [];
        for (const saved of savedTabs) {
          if (sessions.has(saved.id)) running.push(saved);
          else if (!open.has(saved.id)) {
            deleteOpenTab(saved.id).catch(() => {});
          }
        }
        setBackgroundTabRecords(running);
      } catch {
        // Nothing comes back, the app still opens.
      } finally {
        // Split tabs need their child tabs, so they come back last.
        store.dispatch({ type: "restoreSplits", saved: savedSplits() });
        setTabsReady(true);
      }
    }

    void loadSavedTabs();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restores once, when hosts, preferences and plugins are ready
  }, [hostsLoaded, userPrefsLoaded, pluginsSettled]);

  useEffect(() => {
    if (!splitsRestored) return;
    localStorage.setItem(SPLITS_KEY, JSON.stringify(serializeSplitTabs(tabs)));
  }, [tabs, splitsRestored]);

  // Plugins that act once the session is back (the workspaces plugin applies
  // a default workspace) wait for this.
  useEffect(() => {
    if (tabsReady) notifyShellReady();
  }, [tabsReady]);

  useEffect(() => {
    if (!tabsReady) return;
    const saveFront = () => {
      const model = store.get();
      const id = workingTabId(model) ?? model.activeId;
      const front = model.tabs.find((tab) => tab.id === id)?.instanceId;
      if (front) localStorage.setItem(FRONT_KEY, front);
    };
    saveFront();
    return store.subscribe(saveFront);
  }, [store, tabsReady]);

  // Debounced: when the tab order or a group changes, save both.
  const orderKeyRef = useRef("");
  useEffect(() => {
    if (!tabsReady) return;
    const persistable = tabs.filter((tab) => isPersistentTabType(tab.type));
    const orderKey = JSON.stringify(
      persistable.map((tab) => [tab.instanceId, tab.group]),
    );
    if (orderKey === orderKeyRef.current) return;
    const timer = setTimeout(() => {
      orderKeyRef.current = orderKey;
      const saved = savedPlaces.current;
      const open = new Set(persistable.map((tab) => tab.instanceId));
      for (const id of saved.keys()) if (!open.has(id)) saved.delete(id);
      persistable.forEach((tab, i) => {
        const place = placeOf(i, tab.group);
        if (saved.get(tab.instanceId) === place) return;
        saved.set(tab.instanceId, place);
        patchOpenTab(tab.instanceId, {
          tabOrder: i,
          tabGroup: tab.group ?? null,
        }).catch(() => saved.delete(tab.instanceId));
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [tabs, tabsReady]);

  // Tells plugins the arrangement changed, e.g. so the workspaces plugin can
  // keep its last-session snapshot current.
  useEffect(() => {
    if (tabsReady) notifyTabsChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's layout values are part of the change being watched
  }, [tabs, tabsReady, ...layoutDeps]);

  // Edited hosts reach their open tabs, e.g. a new terminal theme or name.
  useEffect(() => {
    if (hosts.length === 0) return;
    const before = new Map(store.get().tabs.map((tab) => [tab.id, tab.label]));
    store.dispatch({ type: "syncHosts", hosts });
    for (const tab of store.get().tabs) {
      if (tab.label === before.get(tab.id)) continue;
      if (!tab.instanceId || !isPersistentTabType(tab.type)) continue;
      patchOpenTab(tab.instanceId, { label: tab.label }).catch(() => {});
    }
  }, [hosts, store]);

  // Closing the page would drop live sessions, so the browser asks first.
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const connected = store
        .get()
        .tabs.some(
          (tab) =>
            isSessionTabType(tab.type) &&
            tab.terminalRef?.current?.isConnected?.() === true,
        );
      if (!connected) return;
      event.preventDefault();
      event.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [store]);

  return {
    tabsReady,
    backgroundTabRecords,
    setBackgroundTabRecords,
    restoredRef,
  };
}
