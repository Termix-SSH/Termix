import type { ConfirmOptions } from "@/components/surface/surface-hooks";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
} from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { Host, Tab, TabType } from "@/types/ui-types";
import { patchOpenTab, type UserPreferences } from "@/api/open-tabs-api";
import { createSSHHost } from "@/api/ssh-host-management-api";
import { quickConnectHostToPayload } from "@/sidebar/quick-connect-host";
import { retryIfFailed } from "@/shell/reconnect-tabs";
import { closePopouts } from "@/shell/popout";
import { getTabType } from "@/registry/tab-registry";
import {
  OPEN_PLUGINS_EVENT,
  OPEN_PLUGIN_SETTINGS_EVENT,
} from "@/plugins/open-plugins";
import { useTabHistory } from "./use-tab-history";
import { OPEN_START_WORKSPACE, startPageToOpen } from "./start-page";
import { startPageWorkspace } from "@/types/saved-workspaces/payload";
import { invokeAction } from "@/registry/action-registry";
import { getLayout } from "@/shell/layout/use-layout";
import { createTabActions } from "./tab-actions";
import { useTabPersistence } from "./use-tab-persistence";
import {
  createTabsStore,
  dashboardTab,
  initialTabs,
  topLevelTabs,
  workingTabId,
} from "./tabs-state";

export function useSplitLabel() {
  const { t } = useTranslation();
  return (number: number) => t("splitScreen.defaultLabel", { number });
}

function readShowTabNumbers(): boolean {
  return localStorage.getItem("showTabNumbers") === "true";
}

/** The React side of the tab store: effects, history and derived values. */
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
  const [store] = useState(() =>
    createTabsStore(initialTabs(dashboardTab(t("nav.dashboard")))),
  );
  const model = useSyncExternalStore(store.subscribe, store.get);
  const { tabs, activeId: activeTabId } = model;

  const [retryTab, setRetryTab] = useState<{ id: string } | null>(null);
  const actions = useMemo(
    () =>
      createTabActions({
        store,
        t,
        hostsRef,
        confirmRef,
        onRetry: (id) => setRetryTab({ id }),
      }),
    [store, t, hostsRef, confirmRef],
  );
  // Runs after the render that handed the session its new host.
  useEffect(() => {
    if (!retryTab) return;
    const tab = store.get().tabs.find((entry) => entry.id === retryTab.id);
    void retryIfFailed(tab?.terminalRef?.current).catch(() => {});
  }, [retryTab, store]);

  const { restoredRef, ...persisted } = useTabPersistence({
    store,
    tabs,
    splitsRestored: model.splitsRestored,
    hosts,
    hostsLoaded,
    userPrefs,
    userPrefsLoaded,
    pluginsSettled,
    layoutDeps,
  });
  const { tabsReady } = persisted;

  const isTopLevel = useCallback(
    (id: string) => topLevelTabs(store.get().tabs).some((tab) => tab.id === id),
    [store],
  );
  const tabHistory = useTabHistory({
    activeTabId,
    isOpen: isTopLevel,
    isTopLevel,
    setActiveTabId: actions.setActiveTabId,
  });

  // Panels that type into a terminal act on "the terminal you're working in".
  // Once those panels can themselves be the active tab, activeTabId points at
  // the panel and the lookup misses, so remember the last terminal instead.
  const working = workingTabId(model) ?? "";
  const [lastTerminalTabId, setLastTerminalTabId] = useState(activeTabId);
  useEffect(() => {
    const tab = tabs.find((t) => t.id === working);
    if (tab && getTabType(tab.type)?.commandTarget) {
      setLastTerminalTabId(tab.id);
    }
  }, [working, tabs]);

  const [showTabNumbers, setShowTabNumbers] = useState(readShowTabNumbers);
  useEffect(() => {
    const handler = () => setShowTabNumbers(readShowTabNumbers());
    window.addEventListener("showTabNumbersChanged", handler);
    return () => window.removeEventListener("showTabNumbersChanged", handler);
  }, []);

  // A tab coming to the front fits itself to the space it has now.
  useEffect(() => {
    const ref = store.get().tabs.find((t) => t.id === activeTabId)?.terminalRef;
    if (!ref) return;
    let innerRafId: number;
    const outerRafId = requestAnimationFrame(() => {
      innerRafId = requestAnimationFrame(() => {
        ref.current?.fit?.();
        ref.current?.notifyResize?.();
        ref.current?.refresh?.();
      });
    });
    return () => {
      cancelAnimationFrame(outerRafId);
      cancelAnimationFrame(innerRafId);
    };
  }, [activeTabId, store]);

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

  // Settings > Layout > Open to: the page shown after sign in.
  const startPageDoneRef = useRef(false);
  useEffect(() => {
    if (!tabsReady || startPageDoneRef.current) return;
    startPageDoneRef.current = true;
    const page = startPageToOpen(
      getLayout().startPage,
      store.get().activeId,
      restoredRef.current,
    );
    const workspace = page && startPageWorkspace(page);
    if (workspace) void invokeAction(OPEN_START_WORKSPACE, workspace);
    else if (page) actions.openSingletonTab(page as TabType);
  }, [tabsReady, store, actions, restoredRef]);

  useEffect(() => {
    const openPlugins = () => actions.openSingletonTab("plugins");
    const openPluginSettings = (event: Event) => {
      const pluginId = (event as CustomEvent<string>).detail;
      if (typeof pluginId !== "string") return;
      actions.openSingletonTab("settings", undefined, undefined, {
        section: `plugin:${pluginId}`,
        revealAt: Date.now(),
      });
    };
    window.addEventListener(OPEN_PLUGINS_EVENT, openPlugins);
    window.addEventListener(OPEN_PLUGIN_SETTINGS_EVENT, openPluginSettings);
    return () => {
      window.removeEventListener(OPEN_PLUGINS_EVENT, openPlugins);
      window.removeEventListener(
        OPEN_PLUGIN_SETTINGS_EVENT,
        openPluginSettings,
      );
    };
  }, [actions]);

  // A moved window never outlives this page: the tabs come back on reload.
  useEffect(() => {
    window.addEventListener("pagehide", closePopouts);
    return () => {
      window.removeEventListener("pagehide", closePopouts);
      closePopouts();
    };
  }, []);

  const terminalTabs = useMemo(
    () => tabs.filter((t) => getTabType(t.type)?.commandTarget),
    [tabs],
  );
  // What command-target panels act on. Falls back to the remembered
  // terminal when the active tab isn't one, and drops it once it's closed.
  const targetTerminalTab =
    terminalTabs.find((t) => t.id === working) ??
    terminalTabs.find((t) => t.id === lastTerminalTabId);

  return {
    ...actions,
    ...persisted,
    store,
    hostsRef,
    tabs,
    activeTabId,
    tabHistory,
    saveQuickConnectHost,
    showTabNumbers,
    terminalTabs,
    targetTerminalTab,
  };
}

export type TabsState = ReturnType<typeof useTabs>;
