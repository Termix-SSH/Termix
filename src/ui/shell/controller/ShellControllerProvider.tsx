import { NewGroupPrompt } from "../NewGroupPrompt";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useHostLinks } from "./use-host-links";
import { useAppViewLink } from "./use-app-view-link";
import { useIsMobile } from "@/hooks/use-mobile";
import { isElectron } from "@/lib/electron";
import {
  type ConfirmOptions,
  useConfirm,
} from "@/components/surface/surface-hooks";
import type { Host, TabType } from "@/types/ui-types";
import { openPageWith, closePageWith } from "@/shell/frame/open-page";
import { MANAGE_REQUEST_EVENT, requestManage } from "@/manage/manage-requests";
import { routeManageRequest } from "@/hosts/editor/route-request";
import { useRailItems } from "@/sidebar/rail-items";
import { usePanels } from "@/registry/panel-registry";
import {
  getTabType,
  useTabTypes,
  type TabShellCallbacks,
} from "@/registry/tab-registry";
import { pluginsBooted } from "@/plugin-host/loader";
import { usePluginStore } from "@/registry/plugin-store";
import { setShellCallbacks } from "@/registry/shell-bridge";
import { createTabStageStore } from "@/shell/stage/tab-stage-store";
import { useRegions } from "./use-regions";
import { useHostList } from "./use-hosts";
import { useTabs } from "./use-tabs";
import { useSplit } from "./use-split";
import { useWorkspaceLayout } from "./use-workspace-layout";
import { useShellKeybindings } from "./use-shell-keybindings";
import { useMouseHistoryGuard } from "./use-mouse-history-guard";
import { useShellLifecycle } from "./use-shell-lifecycle";
import { createShellStore, publishShellController } from "./shell-store";
import { topLevelTabs } from "./tabs-state";
import type { ShellController, ShellPalette } from "./types";

// Keep context identity stable during React Fast Refresh.
import {
  ShellControllerContext,
  TabStageContext,
  useOptionalShellController,
} from "./shell-context";

/**
 * Hands the main area's confirm to code outside it, like closeTab. A layout
 * renders it inside the scope its tab-close questions should show in.
 */
export function ShellConfirmCapture(): null {
  // Optional, so the repair view still draws when the shell itself is broken.
  const controller = useOptionalShellController();
  const confirm = useConfirm();
  if (controller) controller.confirmRef.current = confirm;
  return null;
}

/** Owns every bit of shell state and behaviour a layout draws. */
export function ShellControllerProvider({
  username,
  onLogout,
  children,
}: {
  username: string;
  onLogout: (options?: { manual?: boolean }) => void;
  children: React.ReactNode;
}) {
  // Re-render when plugins add or remove rail items, panels or tabs.
  useRailItems();
  usePanels();
  useTabTypes();
  const { settled } = usePluginStore();
  const [pluginsSettled, setPluginsSettled] = useState(false);
  useEffect(() => {
    if (!settled) return;
    // Saved tabs can depend on types registered by a background frame.
    let current = true;
    const ready = () => {
      if (current) setPluginsSettled(true);
    };
    const timer = window.setTimeout(ready, 15_000);
    void pluginsBooted()
      .then(ready, ready)
      .finally(() => window.clearTimeout(timer));
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [settled]);
  const isMobile = useIsMobile();
  const [stageStore] = useState(createTabStageStore);
  // The root confirm, for questions the shell itself asks (closing a tab).
  const confirmRef = useRef<
    ((options: ConfirmOptions) => Promise<boolean>) | null
  >(null);
  const lifecycle = useShellLifecycle({ onLogout });
  const regions = useRegions(isMobile);
  const hosts = useHostList();
  const [paletteOpen, setPaletteOpen] = useState(false);

  const tabsState = useTabs({
    hosts: hosts.list,
    hostsRef: hosts.listRef,
    hostsLoaded: hosts.loaded,
    reloadHosts: hosts.reload,
    userPrefs: lifecycle.userPrefs,
    userPrefsLoaded: lifecycle.userPrefsLoaded,
    pluginsSettled,
    confirmRef,
    layoutDeps: [
      regions.left.view,
      regions.left.open,
      regions.left.width,
      regions.right.view,
      regions.right.width,
    ],
  });
  // Add and edit requests open their own pages. The ref keeps the listener
  // on current tabs and hosts without re-subscribing every render.
  const routeRef = useRef(() => {});
  routeRef.current = () =>
    routeManageRequest({
      hosts: hosts.listRef.current,
      openHostTab: (host, type, data) =>
        tabsState.openTab(host, type as TabType, undefined, { data }),
      openPage: (type) => tabsState.openSingletonTab(type as TabType),
    });
  useEffect(() => {
    const route = () => routeRef.current();
    window.addEventListener(MANAGE_REQUEST_EVENT, route);
    return () => window.removeEventListener(MANAGE_REQUEST_EVENT, route);
  }, []);
  const { tabs, activeTabId } = tabsState;

  const palette = useMemo<ShellPalette>(
    () => ({
      isOpen: paletteOpen,
      open: () => setPaletteOpen(true),
      close: () => setPaletteOpen(false),
      setOpen: setPaletteOpen,
    }),
    [paletteOpen],
  );
  const topLevel = useMemo(() => topLevelTabs(tabs), [tabs]);
  const setSidebarOpen = regions.left.setOpen;
  const { openTab } = tabsState;
  const editHostInManager = useCallback(
    (host: Host) => {
      openTab(host, "host-edit");
      if (isMobile) setSidebarOpen(false);
    },
    [openTab, isMobile, setSidebarOpen],
  );

  /**
   * What plugins may ask of the shell. Rebuilt every render so it always
   * closes over current state, and published to the plugin runtime.
   */
  const shellCallbacksImpl: TabShellCallbacks = {
    openTab: (host, type, options) => {
      if (!host || getTabType(type)?.singleton) {
        tabsState.openSingletonTab(
          type,
          undefined,
          host ?? undefined,
          options?.data,
          options?.label,
        );
        return;
      }
      tabsState.openTab(host, type, undefined, options);
    },
    openSingletonTab: (type, options) =>
      tabsState.openSingletonTab(
        type,
        undefined,
        undefined,
        options?.data,
        options?.label,
      ),
    connectHost: (host, type) => tabsState.connectHost(host, type as TabType),
    closeTab: (tabId) => tabsState.closeTab(tabId),
    renameTab: (tabId, label) => tabsState.renameTab(tabId, label),

    // Panels that used to open in the sidebar now open as pages.
    openRailView: (id) =>
      openPageWith(
        {
          tabs,
          activeId: activeTabId,
          openSingleton: (type) => tabsState.openSingletonTab(type as TabType),
        },
        id,
      ),
    closeRailView: (id) =>
      closePageWith(
        { tabs, activeId: activeTabId, close: tabsState.closeTab },
        id,
      ),
    openHostEditor: (draft) =>
      requestManage({ kind: "host", hostId: null, draft }),
    editHost: (hostId) => {
      requestManage({ kind: "host", hostId: String(hostId) });
      if (isMobile) regions.left.setOpen(false);
    },
    saveQuickConnect: tabsState.saveQuickConnectHost,
    confirm: (options) =>
      confirmRef.current ? confirmRef.current(options) : Promise.resolve(false),
  };

  // Tabs get one stable bag that forwards to the latest callbacks, so a shell
  // render does not re-render every open tab.
  const shellImplRef = useRef(shellCallbacksImpl);
  useLayoutEffect(() => {
    shellImplRef.current = shellCallbacksImpl;
  });
  const callbacks = useMemo<TabShellCallbacks>(
    () => ({
      openTab: (...args) => shellImplRef.current.openTab(...args),
      openSingletonTab: (...args) =>
        shellImplRef.current.openSingletonTab(...args),
      connectHost: (...args) => shellImplRef.current.connectHost(...args),
      closeTab: (...args) => shellImplRef.current.closeTab(...args),
      renameTab: (...args) => shellImplRef.current.renameTab(...args),
      openRailView: (...args) => shellImplRef.current.openRailView(...args),
      closeRailView: (...args) => shellImplRef.current.closeRailView(...args),
      openHostEditor: (...args) =>
        shellImplRef.current.openHostEditor?.(...args),
      editHost: (...args) => shellImplRef.current.editHost?.(...args),
      saveQuickConnect: (...args) =>
        shellImplRef.current.saveQuickConnect!(...args),
      confirm: (...args) => shellImplRef.current.confirm!(...args),
    }),
    [],
  );

  // Panels close the sidebar on mobile after opening something, the same as
  // the hosts panel does.
  const panelCallbacks = useMemo<TabShellCallbacks>(
    () => ({
      ...callbacks,
      openTab: (...args) => {
        callbacks.openTab(...args);
        if (isMobile) setSidebarOpen(false);
      },
    }),
    [callbacks, isMobile, setSidebarOpen],
  );

  // Resize all terminals in panes + active terminal when split mode or sidebar changes
  const { store } = tabsState;
  const resizeAllTerminals = useCallback(
    () =>
      requestAnimationFrame(() => {
        for (const tab of store.get().tabs) {
          tab.terminalRef?.current?.fit?.();
          tab.terminalRef?.current?.notifyResize?.();
        }
      }),
    [store],
  );

  const { split, splitShapeKey, splitActions } = useSplit({
    tabsState,
    isMobile,
    paneEls: stageStore.paneEls,
    callbacks,
    resizeAllTerminals,
  });

  useEffect(() => {
    // Refitting every terminal on each drag frame is what made sidebar drags
    // stutter; fit once when the drag ends instead.
    if (regions.left.dragging || regions.right.dragging) return;
    const id = resizeAllTerminals();
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the layout changes, after a drag ends
  }, [
    splitShapeKey,
    regions.left.width,
    regions.left.open,
    regions.right.width,
    regions.right.view,
    regions.left.dragging,
    regions.right.dragging,
  ]);

  useWorkspaceLayout(tabsState, regions, confirmRef);
  useHostLinks({
    hostsRef: hosts.listRef,
    // Restoring saved tabs picks the tab in front, so links wait for it.
    ready: hosts.loaded && tabsState.tabsReady,
    connectHost: (host) => tabsState.connectHost(host),
    confirmRef,
    askToConnect: () => tabsState.openSingletonTab("quick-connect"),
  });
  useAppViewLink({
    tabsReady: tabsState.tabsReady,
    pluginsSettled,
    openTab: callbacks.openTab,
  });
  useMouseHistoryGuard(tabsState.tabHistory);
  useShellKeybindings({
    tabsState,
    regions,
    palette,
    splitActions,
    toggleFullscreen: lifecycle.toggleAppFullscreen,
  });

  useEffect(() => {
    setShellCallbacks(callbacks);
  });

  const { userPrefs, setUserPrefs, isAdmin } = lifecycle;
  const { connectHost } = tabsState;
  const settings = useMemo<ShellController["settings"]>(
    () => ({
      username,
      isAdmin,
      onLogout,
      userPrefs,
      onPrefsChange: (updates) =>
        setUserPrefs((current) => ({ ...current, ...updates })),
      onOpenHostTab: (host: Host) => connectHost(host),
    }),
    [username, isAdmin, onLogout, userPrefs, setUserPrefs, connectHost],
  );

  const {
    list: hostList,
    tree: hostTree,
    loading: hostsLoading,
    loaded: hostsLoaded,
    reload: reloadHosts,
  } = hosts;
  const shellHosts = useMemo<ShellController["hosts"]>(
    () => ({
      list: hostList,
      tree: hostTree,
      loading: hostsLoading,
      loaded: hostsLoaded,
      reload: reloadHosts,
      edit: editHostInManager,
    }),
    [
      hostList,
      hostTree,
      hostsLoading,
      hostsLoaded,
      reloadHosts,
      editHostInManager,
    ],
  );

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const controller: ShellController = {
    username,
    isAdmin: lifecycle.isAdmin,
    isMobile,
    isElectron: isElectron(),
    pluginsSettled,
    logout: onLogout,
    tabs: {
      list: tabs,
      topLevel,
      activeId: activeTabId,
      active: activeTab,
      ready: tabsState.tabsReady,
      terminalTabs: tabsState.terminalTabs,
      targetTerminal: tabsState.targetTerminalTab,
      showNumbers: tabsState.showTabNumbers,
      background: tabsState.backgroundTabRecords,
      setBackground: tabsState.setBackgroundTabRecords,
      setActive: tabsState.setActiveTabId,
      setGroup: tabsState.setTabGroup,
      reorder: tabsState.reorderTopLevelTabs,
      open: tabsState.openTab,
      openSingleton: tabsState.openSingletonTab,
      openMultiInstance: tabsState.openMultiInstanceTab,
      connectHost: tabsState.connectHost,
      close: tabsState.closeTab,
      rename: tabsState.renameTab,
      refresh: tabsState.refreshTab,
      moveToWindow: tabsState.moveToWindow,
      reopenClosed: tabsState.reopenClosed,
      reconnectAll: tabsState.reconnectAllDisconnected,
      handleFor: tabsState.handleFor,
    },
    split,
    hosts: shellHosts,
    regions,
    palette,
    fullscreen: {
      active: lifecycle.isAppFullscreen,
      toggle: lifecycle.toggleAppFullscreen,
    },
    callbacks,
    panelCallbacks,
    settings,
    confirmRef,
    resizeAllTerminals,
  };

  const [shellStore] = useState(() => createShellStore(controller));
  useLayoutEffect(() => {
    shellStore.set(controller);
    publishShellController(controller);
  });
  useEffect(() => () => publishShellController(null), []);

  return (
    <TabStageContext.Provider value={stageStore}>
      <ShellControllerContext.Provider value={shellStore}>
        {children}
        <NewGroupPrompt onName={tabsState.setTabGroup} />
      </ShellControllerContext.Provider>
    </TabStageContext.Provider>
  );
}
