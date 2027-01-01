import { usePluginUiPreferences, useTranslation } from "@/app-api";
import { recordHostActionPreference } from "@/lib/local-adaptive-preferences";
import {
  defaultConnectAction,
  hostActionsFor,
  useHostActions,
  type HostActionDef,
} from "@/registry/host-contributions";
import { shell } from "@/registry/shell-bridge";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import { useHostRowFrame } from "@/shell/frame/host-row-frame";
import { markTabSurfaceUsed } from "@/shell/tabUtils";
import type { HostClickBehavior } from "@/types/host-sidebar-preferences";
import type { Host, TabType } from "@/types/ui-types";
import {
  HOST_PAGE_TAB,
  hostToolsMode,
  openInHostPage,
  opensInHostPage,
  useBarActions,
  useHostRowPrefs,
} from "../host-bar-actions";
import { buildRowEntries, resolveRowClick } from "./host-row-model";

interface HostOpenOptions {
  data?: Record<string, unknown>;
  label?: string;
  forceNewTab?: boolean;
}

export type OpenHostTab = (type: TabType, options?: HostOpenOptions) => void;

/** Opens a host's tools for one row. */
function hostOpener({
  host,
  onOpenTab,
  focusExistingTab,
  toolsInPage,
}: {
  host: Host;
  onOpenTab: OpenHostTab;
  focusExistingTab: boolean;
  toolsInPage: boolean;
}) {
  const openTab: OpenHostTab = (type, options) => {
    if (!type) return;
    markTabSurfaceUsed(type);
    recordHostActionPreference(host.id, type);
    onOpenTab(type, {
      ...options,
      forceNewTab: options?.forceNewTab ?? !focusExistingTab,
    });
  };
  // A plugin action opening a tab goes through this row, so it gets the same
  // focus-existing and preference handling as a core one.
  const rowShell: TabShellCallbacks = {
    ...shell,
    openTab: (_host, type, options) => openTab(type, options),
  };
  const openInPage = (type: TabType, section: string) => {
    markTabSurfaceUsed(HOST_PAGE_TAB);
    recordHostActionPreference(host.id, type);
    void openInHostPage(host, section).then((handled) => {
      if (!handled) openTab(type);
    });
  };
  const run = (action: HostActionDef) => {
    if (action.run) action.run(host, rowShell);
    else if (toolsInPage && action.tabType === HOST_PAGE_TAB)
      openInPage(HOST_PAGE_TAB, "overview");
    else if (toolsInPage && opensInHostPage(action))
      openInPage(action.tabType!, action.tabType!);
    else if (action.tabType) openTab(action.tabType);
  };
  return { openTab, openInPage, rowShell, run };
}

/** The ways to open one host, as its row and its menu use them. */
export function useHostRowActions(
  host: Host,
  {
    onOpenTab,
    hostClickBehavior,
  }: { onOpenTab: OpenHostTab; hostClickBehavior: HostClickBehavior },
) {
  const { t } = useTranslation();
  const allActions = useHostActions();
  const actions = hostActionsFor(allActions, host);
  const barActions = useBarActions();
  const rowPrefs = useHostRowPrefs(String(host.id));
  const layout = usePluginUiPreferences<{
    hostTools?: string;
    clickAction?: string;
  }>();
  const frame = useHostRowFrame(host.id);

  const focusExistingTab = hostClickBehavior !== "newTab";
  const availableActions: TabType[] = actions.flatMap((action) =>
    action.tabType ? [action.tabType] : [],
  );
  // Opt in: tools open inside the host page instead of their own tabs, or the
  // host page is the only way in and the row keeps no connect buttons.
  const toolsMode = availableActions.includes(HOST_PAGE_TAB)
    ? hostToolsMode(layout.values.hostTools)
    : "tab";
  const pageOnly = toolsMode === "only";
  // The first way to connect, used when no click action is picked or the
  // picked one does not apply here. Empty when nothing can connect.
  const connectAction: TabType = pageOnly
    ? HOST_PAGE_TAB
    : (defaultConnectAction(allActions, host)?.tabType ?? "");

  const opener = hostOpener({
    host,
    onOpenTab,
    focusExistingTab,
    toolsInPage: toolsMode !== "tab",
  });
  const entries = buildRowEntries(actions, {
    host,
    t,
    barActions,
    hostBar: rowPrefs?.bar,
    shell: opener.rowShell,
    run: opener.run,
  });
  const click = resolveRowClick({
    entries,
    pageOnly,
    hostPick: rowPrefs?.click,
    userPick: layout.values.clickAction,
    hostClickBehavior,
    connectAction,
  });

  /** What a click on the row opens. Host page only mode reuses an open page. */
  const openDefault = (options?: { forceNewTab?: boolean }) => {
    // An open host goes back to the tool it was last on.
    if (!options?.forceNewTab && frame?.activate(host.id)) return;
    if (pageOnly && !options?.forceNewTab) {
      opener.openInPage(HOST_PAGE_TAB, "overview");
      return;
    }
    if (!click.entry) opener.openTab(connectAction || "host-overview", options);
    else if (options?.forceNewTab && click.entry.tabType)
      opener.openTab(click.entry.tabType, options);
    else click.entry.run();
  };

  return {
    actions,
    availableActions,
    entries,
    click,
    pageOnly,
    focusExistingTab,
    rowShell: opener.rowShell,
    openDefault,
  };
}

export type HostRowActions = ReturnType<typeof useHostRowActions>;
