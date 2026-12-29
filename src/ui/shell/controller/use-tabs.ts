import type { ConfirmOptions } from "@/components/surface/surface-hooks";
import { HOST_USED_EVENT } from "@/sidebar/use-smart-folders";
import {
  createRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import {
  closePopouts,
  openPopout,
  popoutTarget,
  type PopoutTarget,
} from "../popout";
import { clusterGroups, setGroupFolded } from "../tab-groups";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { TabHandle } from "@/app-api";
import type { Host, Tab, TabType } from "@/types/ui-types";
import {
  addOpenTab,
  deleteOpenTab,
  getActiveSessions,
  getOpenTabs,
  patchOpenTab,
  type OpenTabRecord,
  type UserPreferences,
} from "@/api/open-tabs-api";
import { createSSHHost } from "@/api/ssh-host-management-api";
import { createId } from "@/lib/create-id";
import { quickConnectHostToPayload } from "@/sidebar/quick-connect-host";
import { rememberLastHost } from "@/lib/device-extras";
import { railItemLabel } from "@/sidebar/rail-items";
import { resolveHostTabType } from "@/registry/host-connection-tabs";
import {
  reconnectDisconnectedTabs,
  retryIfFailed,
} from "@/shell/reconnect-tabs";
import {
  rememberClosedTab,
  takeClosedTab,
  type ClosedTab,
} from "@/shell/closed-tabs";
import { canCloseTab } from "@/shell/tab-close-guards";
import {
  canRestoreTabType,
  getTabType,
  isPersistentTabType,
  isSessionTabType,
} from "@/registry/tab-registry";
import {
  requestFromLegacyEvent,
  requestManage,
} from "@/manage/manage-requests";
import {
  canJoinSplit,
  isSplitTab,
  placeTabInPane,
  removeTab,
  restoreSplitTabs,
  serializeSplitTabs,
} from "@/shell/split/split-tabs";
import { findPane } from "@/shell/split/split-tree";
import { notifyShellReady, notifyTabsChanged } from "@/registry/shell-bridge";
import {
  OPEN_PLUGINS_EVENT,
  OPEN_PLUGIN_SETTINGS_EVENT,
} from "@/plugins/open-plugins";
import type { OpenTabOptions, RestoreTarget } from "./types";
import { useTabHistory } from "./use-tab-history";
import { OPEN_START_WORKSPACE, startPageToOpen } from "./start-page";
import { startPageWorkspace } from "@/types/saved-workspaces/payload";
import { invokeAction } from "@/registry/action-registry";
import { getLayout } from "@/shell/layout/use-layout";

const PENDING_TARGET_MS = 60_000;

/** A tab named after its host follows a rename. A name the user gave stays. */
function renamedLabel(tab: Tab, host: Host): string {
  const number = / \(\d+\)$/.exec(tab.label)?.[0] ?? "";
  const named = tab.label.slice(0, tab.label.length - number.length);
  return !tab.customLabel && named === tab.host?.name
    ? host.name + number
    : tab.label;
}

type TabRef = NonNullable<Tab["terminalRef"]>;

export function dashboardTab(label: string): Tab {
  return {
    id: "dashboard",
    instanceId: "dashboard",
    type: "dashboard",
    label,
    openedAt: Date.now(),
  };
}

/** What the tab code needs from the split code, filled in by useSplit. */
export interface SplitOps {
  unsplit: (splitTabId: string) => void;
  closePaneOf: (splitTabId: string, paneId: string) => void;
}

export function useSplitLabel() {
  const { t } = useTranslation();
  return (number: number) => t("splitScreen.defaultLabel", { number });
}

export function useTabs({
  hosts,
  hostsRef,
  hostsLoaded,
  reloadHosts,
  userPrefs,
  userPrefsLoaded,
  pluginsSettled,
  confirmRef,
  layoutDeps,
}: {
  hosts: Host[];
  hostsRef: MutableRefObject<Host[]>;
  hostsLoaded: boolean;
  reloadHosts: () => Promise<void>;
  userPrefs: UserPreferences;
  userPrefsLoaded: boolean;
  pluginsSettled: boolean;
  confirmRef: MutableRefObject<
    ((options: ConfirmOptions) => Promise<boolean>) | null
  >;
  /** Region state whose change also counts as a layout change for plugins. */
  layoutDeps: unknown[];
}) {
  const { t } = useTranslation();
  const [tabs, setTabs] = useState<Tab[]>([dashboardTab(t("nav.dashboard"))]);
  const [activeTabId, setActiveTabId] = useState("dashboard");
  // Flips to true once the initial DB read (restore or skip) is done. Sync must not fire before this
  const [tabsReady, setTabsReady] = useState(false);
  const [backgroundTabRecords, setBackgroundTabRecords] = useState<
    OpenTabRecord[]
  >([]);
  // Split tabs are restored once their child tabs have stable live ids.
  const paneLayoutRestoredRef = useRef(false);
  const splitTabsRestoredRef = useRef(false);
  const splitOpsRef = useRef<SplitOps>({
    unsplit: () => {},
    closePaneOf: () => {},
  });

  useEffect(() => {
    if (!splitTabsRestoredRef.current) return;
    localStorage.setItem(
      "termix_splitTabs",
      JSON.stringify(serializeSplitTabs(tabs)),
    );
  }, [tabs]);

  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const closeActiveTabRef = useRef<() => void>(() => {});
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);
  const tabHistory = useTabHistory({
    activeTabId,
    isOpen: (id) =>
      tabsRef.current.some((tab) => tab.id === id && !tab.parentSplitTabId),
    isTopLevel: useCallback(
      (id: string) =>
        tabsRef.current.some((tab) => tab.id === id && !tab.parentSplitTabId),
      [],
    ),
    setActiveTabId,
  });

  const terminalRefs = useRef<Map<string, TabRef>>(new Map());

  /** The tab the user is working in: the focused pane's inside a split. */
  function focusedSessionTabId(): string | null {
    const id = activeTabIdRef.current;
    const active = tabsRef.current.find((tab) => tab.id === id);
    if (!isSplitTab(active)) return id || null;
    return findPane(active.split, active.split.focusedPaneId)?.tabId ?? null;
  }

  // ─── Where opened tabs go ─────────────────────────────────────────────────

  /**
   * The pane the next opened tab should fill, set when the user picks one
   * (the empty pane picker, "Open in split"). `fresh` marks a pane created in
   * the same click, which the last committed tabs do not show yet.
   */
  const pendingPaneTargetRef = useRef<{
    splitTabId: string;
    paneId: string;
    at: number;
    fresh: boolean;
    /** How long the aim holds, for clicks that may not open a tab at all. */
    ttl: number;
  } | null>(null);
  // Set while a saved layout is applied, so its tabs stay where it puts them.
  const suppressPaneTargetRef = useRef(false);

  function targetPane(
    splitTabId: string,
    paneId: string,
    fresh = false,
    ttl = PENDING_TARGET_MS,
  ) {
    pendingPaneTargetRef.current = {
      splitTabId,
      paneId,
      at: Date.now(),
      fresh,
      ttl,
    };
  }

  /**
   * Shows a newly opened (or re-focused) tab. It fills the pane the user
   * picked, else the focused pane of the active split when that is empty,
   * else it simply becomes the active tab.
   */
  const placeOpenedTabRef = useRef<(tabId: string) => void>(() => {});
  placeOpenedTabRef.current = (tabId: string) => {
    const current = tabsRef.current;
    const pending = pendingPaneTargetRef.current;
    pendingPaneTargetRef.current = null;
    if (suppressPaneTargetRef.current || tabId === "dashboard") {
      setActiveTabId(tabId);
      return;
    }
    const existing = current.find((tab) => tab.id === tabId);

    let target: { splitTabId: string; paneId: string } | null = null;
    if (pending && Date.now() - pending.at < pending.ttl) {
      const split = current.find((tab) => tab.id === pending.splitTabId);
      if (
        pending.fresh ||
        (isSplitTab(split) && findPane(split.split, pending.paneId))
      ) {
        target = pending;
      }
    }
    // Opening a session that already sits in a split shows it there.
    if (!target && existing?.parentSplitTabId) {
      setActiveTabId(tabId);
      return;
    }
    if (!target) {
      const active = current.find((tab) => tab.id === activeTabIdRef.current);
      if (isSplitTab(active)) {
        const focused = findPane(active.split, active.split.focusedPaneId);
        if (focused && focused.tabId === null) {
          target = { splitTabId: active.id, paneId: focused.id };
        }
      }
    }
    if (!target || (existing && !canJoinSplit(existing))) {
      setActiveTabId(tabId);
      return;
    }
    const { splitTabId, paneId } = target;
    setTabs((prev) => placeTabInPane(prev, splitTabId, paneId, tabId));
    setActiveTabId(splitTabId);
  };

  // Panels that type into a terminal act on "the terminal you're working in".
  // Once those panels can themselves be the active tab, activeTabId points at
  // the panel and the lookup misses, so remember the last terminal instead.
  // In a split, the tab being worked in is the focused pane's.
  const workingTabId = (() => {
    const active = tabs.find((t) => t.id === activeTabId);
    if (!isSplitTab(active)) return activeTabId;
    return findPane(active.split, active.split.focusedPaneId)?.tabId ?? "";
  })();
  const [lastTerminalTabId, setLastTerminalTabId] = useState(activeTabId);
  useEffect(() => {
    const working = tabs.find((t) => t.id === workingTabId);
    if (working && getTabType(working.type)?.commandTarget) {
      setLastTerminalTabId(working.id);
    }
  }, [workingTabId, tabs]);

  const [showTabNumbers, setShowTabNumbers] = useState<boolean>(
    () => localStorage.getItem("showTabNumbers") === "true",
  );
  useEffect(() => {
    const handler = () => {
      setShowTabNumbers(localStorage.getItem("showTabNumbers") === "true");
    };
    window.addEventListener("showTabNumbersChanged", handler);
    return () => window.removeEventListener("showTabNumbersChanged", handler);
  }, []);

  useEffect(() => {
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (!activeTab?.terminalRef) return;
    let innerRafId: number;
    const outerRafId = requestAnimationFrame(() => {
      innerRafId = requestAnimationFrame(() => {
        const ref = activeTab.terminalRef?.current;
        ref?.fit?.();
        ref?.notifyResize?.();
        ref?.refresh?.();
      });
    });
    return () => {
      cancelAnimationFrame(outerRafId);
      cancelAnimationFrame(innerRafId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a tab switch refits, not every change to the tab list
  }, [activeTabId]);

  // Sync tab host data when hosts update (e.g. after editing terminal theme in host settings)
  useEffect(() => {
    if (hosts.length === 0) return;
    const byId = new Map(hosts.map((h) => [h.id, h]));
    setTabs((prev) => {
      let changed = false;
      const next = prev.map((t) => {
        const fresh = t.host ? byId.get(t.host.id) : undefined;
        if (!fresh || fresh === t.host) return t;
        // A reload hands back new objects; only replace hosts that changed so
        // untouched tabs keep their identity and skip a re-render.
        if (JSON.stringify(fresh) === JSON.stringify(t.host)) return t;
        changed = true;
        return { ...t, host: fresh, label: renamedLabel(t, fresh) };
      });
      return changed ? next : prev;
    });
    for (const t of tabsRef.current) {
      const fresh = t.host ? byId.get(t.host.id) : undefined;
      if (!fresh || !t.instanceId || !isPersistentTabType(t.type)) continue;
      const label = renamedLabel(t, fresh);
      if (label !== t.label)
        patchOpenTab(t.instanceId, { label }).catch(() => {});
    }
  }, [hosts]);

  // On load: always read saved tabs from DB so background sessions are preserved across refreshes.
  // If reopenTabsOnLogin is on, also restore them as open tabs in the tab bar.
  const tabRestoreAttemptedRef = useRef(false);
  const tabsRestoredRef = useRef(false);
  useEffect(() => {
    // Waits for plugins too, so a plugin's saved tabs come back as themselves.
    if (!hostsLoaded || !userPrefsLoaded || !pluginsSettled) return;
    if (tabRestoreAttemptedRef.current) return;
    tabRestoreAttemptedRef.current = true;

    async function loadSavedTabs() {
      try {
        const [savedTabs, activeSessions] = await Promise.all([
          getOpenTabs(),
          getActiveSessions(),
        ]);

        if (!Array.isArray(savedTabs) || savedTabs.length === 0) return;

        const sessionByInstanceId = new Map(
          (Array.isArray(activeSessions) ? activeSessions : [])
            .filter((s) => s.tabInstanceId != null)
            .map((s) => [s.tabInstanceId, s]),
        );

        if (userPrefs.reopenTabsOnLogin) {
          const hasPersistentTabs = tabs.some((t) =>
            isPersistentTabType(t.type),
          );
          if (!hasPersistentTabs) {
            const restoredTabs: Tab[] = [];
            const restoredAt = Date.now();
            for (const [index, saved] of (
              savedTabs as OpenTabRecord[]
            ).entries()) {
              const host = saved.hostId
                ? hosts.find((h) => h.id === String(saved.hostId))
                : undefined;
              if (!canRestoreTabType(saved.tabType, host)) continue;

              // Singleton tabs use their type as the stable ID; host-bound tabs
              // get a unique ID. Saved tabs can share a tabOrder (new ones are
              // saved as 0 until the order sync runs), so the index is used.
              const tabId = host
                ? `${host.name}-${saved.tabType}-${restoredAt}-${index}`
                : saved.id;
              const liveSession = sessionByInstanceId.get(saved.id);
              const restoredSessionId =
                liveSession?.sessionId ?? saved.backendSessionId ?? null;

              const isCustomLabel =
                host &&
                saved.label !== host.name &&
                !/^.+ \(\d+\)$/.test(saved.label);

              const ref = isSessionTabType(saved.tabType)
                ? createRef<TabRef["current"]>()
                : undefined;
              if (ref && !terminalRefs.current.has(tabId))
                terminalRefs.current.set(tabId, ref);

              restoredTabs.push({
                id: tabId,
                instanceId: saved.id,
                type: saved.tabType as TabType,
                label: saved.label,
                customLabel: isCustomLabel ? saved.label : undefined,
                host,
                openedAt: new Date(saved.createdAt).getTime(),
                restoredSessionId,
                group: saved.tabGroup ?? undefined,
                terminalRef: ref,
              });
            }

            if (restoredTabs.length > 0) {
              setTabs((prev) => {
                const existingIds = new Set(prev.map((t) => t.id));
                const newTabs = restoredTabs.filter(
                  (t) => !existingIds.has(t.id),
                );
                return newTabs.length > 0 ? [...prev, ...newTabs] : prev;
              });
              setActiveTabId(restoredTabs[0].id);
              tabsRestoredRef.current = true;
            }
            // Restored tabs are in the tab bar, not in background records
          }
        } else {
          // Keep the sessions still running on the server to reopen. The rest
          // can never come back, so forget them or they pile up per reload.
          const open = new Set(tabsRef.current.map((tab) => tab.instanceId));
          const running: OpenTabRecord[] = [];
          for (const saved of savedTabs as OpenTabRecord[]) {
            if (sessionByInstanceId.has(saved.id)) running.push(saved);
            else if (!open.has(saved.id))
              deleteOpenTab(saved.id).catch(() => {});
          }
          setBackgroundTabRecords(running);
        }
      } catch {
        // silently fail
      } finally {
        setTabsReady(true);
      }
    }

    loadSavedTabs();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restores once, when hosts, preferences and plugins are ready
  }, [hostsLoaded, userPrefsLoaded, pluginsSettled]);

  // Plugins that act once the session is back (the workspaces plugin applies
  // a default workspace) wait for this.
  useEffect(() => {
    if (tabsReady) notifyShellReady();
  }, [tabsReady]);

  // Restore split tabs once their child sessions have stable live ids.
  useEffect(() => {
    if (!tabsReady || paneLayoutRestoredRef.current) return;
    paneLayoutRestoredRef.current = true;

    try {
      const savedSplitTabs = JSON.parse(
        localStorage.getItem("termix_splitTabs") ?? "[]",
      ) as unknown;
      if (Array.isArray(savedSplitTabs) && savedSplitTabs.length > 0) {
        setTabs((prev) => restoreSplitTabs(savedSplitTabs, prev));
      }
    } catch {
      // silently fail
    } finally {
      splitTabsRestoredRef.current = true;
    }
  }, [tabsReady, tabs]);

  // Debounced sync: when tab order or a group changes, save both for each persistent tab.
  const orderSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const prevTabOrderRef = useRef<string>("");
  useEffect(() => {
    if (!tabsReady) return;
    const persistable = tabs.filter((t) => isPersistentTabType(t.type));
    const orderKey = JSON.stringify(
      persistable.map((t) => [t.instanceId, t.group]),
    );
    if (orderKey === prevTabOrderRef.current) return;
    prevTabOrderRef.current = orderKey;

    if (orderSyncTimeoutRef.current) clearTimeout(orderSyncTimeoutRef.current);
    orderSyncTimeoutRef.current = setTimeout(() => {
      persistable.forEach((t, i) => {
        patchOpenTab(t.instanceId, {
          tabOrder: i,
          tabGroup: t.group ?? null,
        }).catch(() => {});
      });
    }, 500);

    return () => {
      if (orderSyncTimeoutRef.current)
        clearTimeout(orderSyncTimeoutRef.current);
    };
  }, [tabs, tabsReady]);

  // Tells plugins the arrangement changed, e.g. so the workspaces plugin can
  // keep its last-session snapshot current.
  useEffect(() => {
    if (tabsReady) notifyTabsChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's layout values are part of the change being watched
  }, [tabs, tabsReady, ...layoutDeps]);

  // ─── Tab management ──────────────────────────────────────────────────────

  const openTab = useCallback(function openTab(
    host: Host,
    type: TabType,
    restore?: RestoreTarget,
    options?: OpenTabOptions,
  ) {
    if (!restore) rememberLastHost(host.id);
    if (!restore && !options?.forceNewTab) {
      const reuseByHost = getTabType(type)?.reuseByHost;
      const dataKey = JSON.stringify(options?.data ?? null);
      const existing = tabsRef.current.find(
        (t) =>
          t.type === type &&
          t.host?.id === host.id &&
          (reuseByHost || JSON.stringify(t.data ?? null) === dataKey),
      );
      if (existing) {
        if (reuseByHost && options?.data !== undefined) {
          setTabs((current) =>
            current.map((tab) =>
              tab.id === existing.id ? { ...tab, data: options.data } : tab,
            ),
          );
        }
        placeOpenedTabRef.current(existing.id);
        return existing.id;
      }
    }
    if (!restore && host.id) {
      window.dispatchEvent(
        new CustomEvent(HOST_USED_EVENT, { detail: { hostId: host.id } }),
      );
    }
    const instanceId = restore?.instanceId ?? createId();
    // Unique per open; a timestamp collides when a workspace opens several
    // tabs in the same millisecond.
    const tabId = `${type}-${createId()}`;
    const openedAt = Date.now();
    const ref = isSessionTabType(type)
      ? createRef<TabRef["current"]>()
      : undefined;
    if (ref) terminalRefs.current.set(tabId, ref);

    const savedLabel = restore?.savedLabel;
    // A saved label that doesn't match the bare host name or the auto-numbered pattern is a custom label
    const isCustomLabel =
      savedLabel != null &&
      savedLabel !== host.name &&
      !/^.+ \(\d+\)$/.test(savedLabel);

    // Worked out here, not in the updater: React may run that later, and
    // the saved tab below needs the same label.
    const labelFor = (current: Tab[]) => {
      if (isCustomLabel && savedLabel) return savedLabel;
      if (options?.label) return options.label;
      const count = current.filter(
        (t) =>
          t.type === type && t.label.replace(/ \(\d+\)$/, "") === host.name,
      ).length;
      return count === 0 ? host.name : `${host.name} (${count + 1})`;
    };
    const finalLabel = labelFor(tabsRef.current);

    setTabs((prev) => {
      if (isCustomLabel && savedLabel) {
        return [
          ...prev,
          {
            id: tabId,
            instanceId,
            type,
            label: savedLabel,
            customLabel: savedLabel,
            host,
            openedAt,
            terminalRef: ref,
            restoredSessionId: restore?.restoredSessionId ?? null,
            data: options?.data,
            group: restore?.group,
          },
        ];
      }

      const same = prev.filter(
        (t) =>
          t.type === type && t.label.replace(/ \(\d+\)$/, "") === host.name,
      );
      const label = labelFor(prev);

      // Retrofit the first duplicate's label to "(1)" if needed
      const next =
        same.length === 1 && !/\(\d+\)$/.test(same[0].label)
          ? prev.map((t) =>
              t.id === same[0].id ? { ...t, label: `${host.name} (1)` } : t,
            )
          : prev;

      return [
        ...next,
        {
          id: tabId,
          instanceId,
          type,
          label,
          host,
          openedAt,
          terminalRef: ref,
          restoredSessionId: restore?.restoredSessionId ?? null,
          data: options?.data,
          group: restore?.group,
        },
      ];
    });
    placeOpenedTabRef.current(tabId);

    if (isPersistentTabType(type)) {
      addOpenTab({
        id: instanceId,
        tabType: type,
        hostId: host ? parseInt(host.id) : null,
        label: finalLabel,
        tabOrder: 0,
      }).catch(() => {});
    }

    return tabId;
  }, []);

  function connectHost(
    host: Host,
    preferredType?: TabType,
    options?: OpenTabOptions,
  ) {
    const type = resolveHostTabType(host, preferredType);
    if (!type) return;
    const before = tabsRef.current;
    const id = openTab(host, type, undefined, options);
    if (!options?.retry || !before.some((tab) => tab.id === id)) return;
    // The session reads the host from its tab, so that comes first.
    setTabs((current) =>
      current.map((tab) => (tab.id === id ? { ...tab, host } : tab)),
    );
    setRetryTab({ id });
  }

  const [retryTab, setRetryTab] = useState<{ id: string } | null>(null);
  useEffect(() => {
    const tab = tabsRef.current.find((entry) => entry.id === retryTab?.id);
    void retryIfFailed(tab?.terminalRef?.current).catch(() => {});
  }, [retryTab]);

  const saveQuickConnectHost = useCallback(
    async (tab: Tab, host: Host) => {
      try {
        const savedHost = await createSSHHost(quickConnectHostToPayload(host));
        await patchOpenTab(tab.instanceId, { hostId: savedHost.id });
        await reloadHosts();
        toast.success(t("hosts.hostCreated"));
      } catch (error) {
        toast.error(t("hosts.failedToSave"));
        throw error;
      }
    },
    [reloadHosts, t],
  );

  /** A tab type that opens a fresh tab every time (a local shell). */
  function openMultiInstanceTab(
    type: TabType,
    options?: { host?: Host; data?: Record<string, unknown>; label?: string },
  ): string {
    const instanceId = createId();
    const id = `${type}-${instanceId}`;
    const titleKey = getTabType(type)?.titleKey;
    const title = options?.label ?? (titleKey ? t(titleKey) : type);
    setTabs((current) => {
      const count = current.filter((tab) => tab.type === type).length;
      return [
        ...current,
        {
          id,
          instanceId,
          type,
          label:
            count === 0 || options?.label ? title : `${title} (${count + 1})`,
          openedAt: Date.now(),
          ...(options?.host ? { host: options.host } : {}),
          ...(options?.data !== undefined ? { data: options.data } : {}),
        },
      ];
    });
    placeOpenedTabRef.current(id);
    return id;
  }

  const openSingletonTab = useCallback(
    // `host` optionally preselects a host for a singleton plugin tab.
    function openSingletonTab(
      type: TabType,
      pendingEvent?: string,
      host?: Host,
      data?: Record<string, unknown>,
      tabLabel?: string,
    ): string | undefined {
      // A local shell is never a singleton: each open is its own session.
      if (getTabType(type)?.multiInstance) {
        return openMultiInstanceTab(type, { host, data, label: tabLabel });
      }
      // The old Manage tab is gone: its requests open their own pages.
      if (type === "host-manager") {
        const request = pendingEvent
          ? requestFromLegacyEvent(pendingEvent)
          : null;
        if (request) {
          requestManage(request);
          return undefined;
        }
        return openSingletonTab("hosts");
      }
      if (type === "plugins") {
        return openSingletonTab("settings", undefined, undefined, {
          section: "plugins",
        });
      }
      // Profile and admin are pages of the one Settings tab now.
      if (type === "user-profile" || type === "admin-settings") {
        return openSingletonTab(
          "settings",
          undefined,
          undefined,
          {
            section:
              typeof data?.section === "string"
                ? data.section
                : type === "admin-settings"
                  ? "admin-general"
                  : "account",
          },
          tabLabel,
        );
      }
      // Asking for a page again still goes there after the user moved away
      if (type === "settings" && data?.section && data.revealAt === undefined) {
        data = { ...data, revealAt: Date.now() };
      }
      const id = type;
      const singletonLabels: Partial<Record<TabType, string>> = {
        settings: t("nav.settings"),
        plugins: t("nav.plugins"),
      };
      // A plugin tab names itself; promoted rail panels reuse the rail's own
      // label so the two stay in sync.
      const titleKey = getTabType(type)?.titleKey;
      const label =
        tabLabel ??
        singletonLabels[type] ??
        (titleKey ? t(titleKey) : railItemLabel(type, t));
      setTabs((prev) => {
        const existing = prev.find((t) => t.id === id);
        if (existing) {
          // Refocusing a singleton with a host or data passes it on.
          if (!host && data === undefined) return prev;
          return prev.map((t) =>
            t.id === id
              ? {
                  ...t,
                  ...(host ? { host } : {}),
                  ...(data !== undefined ? { data } : {}),
                }
              : t,
          );
        }
        return [
          ...prev,
          {
            id,
            instanceId: id,
            type,
            label,
            openedAt: Date.now(),
            ...(host ? { host } : {}),
            ...(data !== undefined ? { data } : {}),
          },
        ];
      });
      placeOpenedTabRef.current(id);
      if (isPersistentTabType(type)) {
        addOpenTab({
          id,
          tabType: type,
          hostId: null,
          label,
          tabOrder: 0,
        }).catch(() => {});
      }
      return id;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openMultiInstanceTab reads only t, setters and refs
    [t],
  );

  const openSingletonTabRef = useRef(openSingletonTab);
  openSingletonTabRef.current = openSingletonTab;

  // Settings > Layout > Open to: the page shown after sign in.
  const startPageDoneRef = useRef(false);
  useEffect(() => {
    if (!tabsReady || startPageDoneRef.current) return;
    startPageDoneRef.current = true;
    const page = startPageToOpen(
      getLayout().startPage,
      activeTabId,
      tabsRestoredRef.current,
    );
    const workspace = page && startPageWorkspace(page);
    if (workspace) void invokeAction(OPEN_START_WORKSPACE, workspace);
    else if (page) openSingletonTabRef.current(page as TabType);
    // Runs once, when the tabs are first ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the tabs are first ready
  }, [tabsReady]);

  useEffect(() => {
    const handler = () => openSingletonTabRef.current("plugins");
    window.addEventListener(OPEN_PLUGINS_EVENT, handler);
    return () => window.removeEventListener(OPEN_PLUGINS_EVENT, handler);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const pluginId = (event as CustomEvent<string>).detail;
      if (typeof pluginId !== "string") return;
      openSingletonTabRef.current("settings", undefined, undefined, {
        section: `plugin:${pluginId}`,
        revealAt: Date.now(),
      });
    };
    window.addEventListener(OPEN_PLUGIN_SETTINGS_EVENT, handler);
    return () =>
      window.removeEventListener(OPEN_PLUGIN_SETTINGS_EVENT, handler);
  }, []);

  const getTabCloseLabel = useCallback((tab: Tab) => {
    return tab.customLabel || tab.label || tab.host?.name || String(tab.id);
  }, []);

  const isActiveConnectionTab = useCallback((tab: Tab) => {
    if (!isSessionTabType(tab.type)) return false;
    return tab.terminalRef?.current?.isConnected?.() === true;
  }, []);

  const hasActiveConnection = useCallback(() => {
    return tabsRef.current.some(isActiveConnectionTab);
  }, [isActiveConnectionTab]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasActiveConnection()) return;

      event.preventDefault();
      event.returnValue = "";
      return "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [hasActiveConnection]);

  const doCloseTabRef = useRef<(id: string) => void>(() => {});
  doCloseTabRef.current = doCloseTab;
  function doCloseTab(id: string) {
    const tabToClose = tabs.find((t) => t.id === id);
    if (tabToClose) {
      // Asked before the shell is told to end.
      const handle = tabToClose.terminalRef?.current as
        TabHandle | null | undefined;
      rememberClosedTab(tabToClose, {
        savedHost: (hostId) => hostsRef.current.some((h) => h.id === hostId),
        folder: (
          handle as { shellFolder?: () => string | null } | null | undefined
        )?.shellFolder?.(),
      });
    }
    if (tabToClose?.terminalRef?.current?.disconnect) {
      try {
        tabToClose.terminalRef.current.disconnect();
      } catch (error) {
        console.error("Could not disconnect the closing tab", error);
      }
    }
    if (tabToClose?.instanceId && isPersistentTabType(tabToClose.type)) {
      deleteOpenTab(tabToClose.instanceId).catch(() => {});
    }

    terminalRefs.current.delete(id);
    if (isSplitTab(tabToClose)) {
      splitOpsRef.current.unsplit(id);
      return;
    }
    if (id === activeTabId) {
      const remaining = tabs.filter(
        (tab) => tab.id !== id && !tab.parentSplitTabId,
      );
      // Go back to the tab used before this one, like closing a browser tab.
      const previous = tabHistory.recent(id);
      setActiveTabId(
        previous && remaining.some((tab) => tab.id === previous)
          ? previous
          : remaining.length > 0
            ? remaining[remaining.length - 1].id
            : "dashboard",
      );
    }
    setTabs((prev) => {
      // A pane that held the tab stays, empty and focused, ready for the next one.
      const next = removeTab(prev, id);
      if (next.length === 0) return [dashboardTab(t("nav.dashboard"))];
      return next;
    });
  }

  /**
   * Brings a closed tab back, the newest one when no id is given. A session
   * the server still holds is taken back; else a new one opens in the folder
   * the shell was in.
   */
  async function reopenClosedTab(entryId?: string) {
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
    const options = {
      data: Object.keys(data).length ? data : undefined,
      label: entry.customLabel,
    };
    if (getTabType(entry.type)?.multiInstance)
      return openMultiInstanceTab(entry.type, options);
    return openSingletonTab(
      entry.type,
      undefined,
      undefined,
      options.data,
      entry.label,
    );
  }
  const reopenClosedRef = useRef(reopenClosedTab);
  reopenClosedRef.current = reopenClosedTab;
  const reopenClosed = useCallback(
    (entryId?: string) => void reopenClosedRef.current(entryId),
    [],
  );

  async function reconnectAllDisconnected() {
    const { reconnected, failed } = await reconnectDisconnectedTabs(
      tabsRef.current,
    );
    if (reconnected || !failed)
      toast(
        t(
          reconnected
            ? "nav.reconnectingTerminals"
            : "nav.noDisconnectedTerminals",
          { count: reconnected },
        ),
      );
    if (failed)
      toast.error(t("nav.reconnectTerminalsFailed", { count: failed }));
  }
  const reconnectAllRef = useRef<() => Promise<void> | void>(() => {});
  reconnectAllRef.current = reconnectAllDisconnected;

  function refreshTab(id: string) {
    const tab = tabs.find((t) => t.id === id);
    const handle = tab?.terminalRef?.current;
    if (!handle) return;
    // Session tabs expose one or the other on their handle.
    if (handle.reconnect) handle.reconnect();
    else handle.refresh?.();
  }

  async function closeTab(id: string) {
    const tab = tabsRef.current.find((t) => t.id === id);
    const guard = tab?.terminalRef?.current?.confirmClose;
    if (guard && !(await guard())) return;
    if (!(await canCloseTab(id, confirmRef.current ?? undefined))) return;
    const confirmEnabled = localStorage.getItem("confirmTabClose") === "true";
    const connected =
      !!tab &&
      isSessionTabType(tab.type) &&
      (await tab.terminalRef?.current?.isConnected?.()) === true;
    if (tab && confirmEnabled && connected) {
      const ask = confirmRef.current;
      const ok = ask
        ? await ask({
            title: t("nav.confirmCloseHost", { host: getTabCloseLabel(tab) }),
            confirmLabel: t("nav.close"),
          })
        : true;
      if (!ok) return;
    }
    doCloseTabRef.current(id);
  }

  // In a split, closing acts on the focused pane: its session, or the pane
  // itself once it is empty.
  closeActiveTabRef.current = () => {
    const id = activeTabIdRef.current;
    const active = tabsRef.current.find((tab) => tab.id === id);
    if (isSplitTab(active)) {
      const tabId = focusedSessionTabId();
      if (tabId) closeTab(tabId);
      else
        splitOpsRef.current.closePaneOf(active.id, active.split.focusedPaneId);
      return;
    }
    if (id !== "dashboard") closeTab(id);
  };

  function renameTab(tabId: string, newLabel: string) {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId ? { ...t, customLabel: newLabel, label: newLabel } : t,
      ),
    );
    const tab = tabs.find((t) => t.id === tabId);
    if (tab?.instanceId && isPersistentTabType(tab.type)) {
      patchOpenTab(tab.instanceId, { label: newLabel }).catch(() => {});
    }
  }

  /**
   * Moves a terminal into its own window. The tab leaves this one without
   * ending the session, and comes back when that window closes.
   */
  function moveToWindow(id: string) {
    const tab = tabsRef.current.find((t) => t.id === id);
    const target = tab && popoutTarget(tab);
    if (!tab || !target) return;
    const closed = (ended: boolean) => {
      if (!ended) return void takeBackRef.current(tab, target);
      deleteOpenTab(target.instanceId).catch(() => {});
    };
    if (!openPopout(target, closed)) {
      toast.error(t("nav.popupBlocked"));
      return;
    }
    terminalRefs.current.delete(id);
    if (id === activeTabIdRef.current) {
      const previous = tabHistory.recent(id);
      setActiveTabId(
        previous && tabsRef.current.some((other) => other.id === previous)
          ? previous
          : "dashboard",
      );
    }
    setTabs((prev) => {
      const next = removeTab(prev, id);
      if (next.length === 0) return [dashboardTab(t("nav.dashboard"))];
      return next;
    });
  }

  async function takeBack(tab: Tab, target: PopoutTarget) {
    const host = hostsRef.current.find((h) => h.id === String(target.hostId));
    if (!host) return;
    // The other window may have reconnected into a new session.
    const live = (await getActiveSessions().catch(() => [])).find(
      (s) => s.tabInstanceId === target.instanceId,
    );
    openTab(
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
    if (tab.group) setTabGroup(`group:${tab.group}`, tab.group);
  }
  const takeBackRef = useRef(takeBack);
  takeBackRef.current = takeBack;

  // A moved window never outlives this page: the tabs come back on reload.
  useEffect(() => {
    window.addEventListener("pagehide", closePopouts);
    return () => {
      window.removeEventListener("pagehide", closePopouts);
      closePopouts();
    };
  }, []);

  function reorderTopLevelTabs(reordered: Tab[]) {
    setTabs((prev) => [
      ...clusterGroups(reordered),
      ...prev.filter((tab) => tab.parentSplitTabId),
    ]);
  }

  /** Puts a tab in a group, or takes it out with null. */
  const setTabGroup = useCallback((tabId: string, group: string | null) => {
    setTabs((prev) =>
      clusterGroups(
        prev.map((tab) =>
          tab.id === tabId ? { ...tab, group: group ?? undefined } : tab,
        ),
      ),
    );
    // A group just chosen is one to look into.
    if (group) setGroupFolded(group, false);
  }, []);

  const terminalTabs = tabs.filter((t) => getTabType(t.type)?.commandTarget);
  // What command-target panels act on. Falls back to the remembered
  // terminal when the active tab isn't one, and drops it once it's closed.
  const targetTerminalTabId = terminalTabs.some((t) => t.id === workingTabId)
    ? workingTabId
    : terminalTabs.some((t) => t.id === lastTerminalTabId)
      ? lastTerminalTabId
      : "";

  return {
    setTabGroup,
    tabs,
    setTabs,
    activeTabId,
    setActiveTabId,
    tabHistory,
    tabsReady,
    backgroundTabRecords,
    setBackgroundTabRecords,
    tabsRef,
    activeTabIdRef,
    closeActiveTabRef,
    reconnectAllRef,
    terminalRefs,
    splitOpsRef,
    suppressPaneTargetRef,
    pendingPaneTargetRef,
    openSingletonTabRef,
    hostsRef,
    focusedSessionTabId,
    targetPane,
    openTab,
    connectHost,
    saveQuickConnectHost,
    openMultiInstanceTab,
    openSingletonTab,
    doCloseTab,
    closeTab,
    renameTab,
    refreshTab,
    moveToWindow,
    reopenClosed,
    reconnectAllDisconnected,
    reorderTopLevelTabs,
    showTabNumbers,
    terminalTabs,
    targetTerminalTab: terminalTabs.find((t) => t.id === targetTerminalTabId),
    handleFor: (id: string) =>
      terminalRefs.current.get(id)?.current as TabHandle | null | undefined,
  };
}

export type TabsState = ReturnType<typeof useTabs>;
