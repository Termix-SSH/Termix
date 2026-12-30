import type { ConfirmOptions } from "@/components/surface/surface-hooks";
import type { MutableRefObject } from "react";
import type { TabHandle } from "@/app-api";
import type { Host, HostFolder, Tab, TabType } from "@/types/ui-types";
import type { OpenTabRecord, UserPreferences } from "@/api/open-tabs-api";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import type { SplitViewActions } from "@/shell/split/SplitView";
import type {
  NewTabOption,
  PickHostTarget,
} from "@/shell/split/EmptyPanePicker";
import type {
  PaneToolPick,
  SplitSummary,
  SplitTab,
  TabSplitAction,
} from "@/shell/split/split-tabs";
import type { HostActionDef } from "@/registry/host-contributions";

interface DockRegion {
  view: string;
  open: boolean;
  width: number;
  dragging: boolean;
  setView: (view: string | ((prev: string) => string)) => void;
  setOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setWidth: (width: number) => void;
  startResize: (e: React.MouseEvent) => void;
  resetWidth: () => void;
}

interface RightDockRegion {
  view: string | null;
  open: boolean;
  width: number;
  dragging: boolean;
  setView: (
    view: string | null | ((prev: string | null) => string | null),
  ) => void;
  setWidth: (width: number) => void;
  startResize: (e: React.MouseEvent) => void;
  resetWidth: () => void;
}

export interface ShellRegions {
  left: DockRegion;
  right: RightDockRegion;
  /** What clicking a rail item does: toggles or switches the left dock. */
  railClick: (view: string) => void;
  openInRightDock: (view: string) => void;
  toggleRightDock: () => void;
}

export interface OpenTabOptions {
  data?: Record<string, unknown>;
  label?: string;
  forceNewTab?: boolean;
  /** Connects again when the tab is already open and not connected. */
  retry?: boolean;
  /** Only adds it, for a caller that arranges the tabs itself. */
  background?: boolean;
}

export interface MultiInstanceOptions {
  host?: Host;
  data?: Record<string, unknown>;
  label?: string;
  /** Only adds it, for a caller that arranges the tabs itself. */
  background?: boolean;
}

export interface RestoreTarget {
  instanceId: string;
  restoredSessionId: string | null;
  savedLabel?: string;
  group?: string;
}

interface ShellTabs {
  list: Tab[];
  /** Tabs shown in a tab bar: everything not sitting inside a split. */
  topLevel: Tab[];
  activeId: string;
  active: Tab | undefined;
  ready: boolean;
  /** Tabs panels can type into. */
  terminalTabs: Tab[];
  /** The terminal command panels act on right now. */
  targetTerminal: Tab | undefined;
  showNumbers: boolean;
  background: OpenTabRecord[];
  setBackground: (
    next: OpenTabRecord[] | ((prev: OpenTabRecord[]) => OpenTabRecord[]),
  ) => void;
  setActive: (id: string) => void;
  /** Puts a tab in a named group, or takes it out with null. */
  setGroup: (tabId: string, group: string | null) => void;
  reorder: (topLevel: Tab[]) => void;
  open: (
    host: Host,
    type: TabType,
    restore?: RestoreTarget,
    options?: OpenTabOptions,
  ) => string;
  openSingleton: (
    type: TabType,
    pendingEvent?: string,
    host?: Host,
    data?: Record<string, unknown>,
    label?: string,
    background?: boolean,
  ) => string | undefined;
  openMultiInstance: (type: TabType, options?: MultiInstanceOptions) => string;
  connectHost: (host: Host, type?: TabType, options?: OpenTabOptions) => void;
  close: (id: string) => Promise<void>;
  rename: (id: string, label: string) => void;
  refresh: (id: string) => void;
  /** Moves a connected terminal into its own window, until that one closes. */
  moveToWindow: (id: string) => void;
  /** The newest closed tab, or the one with this id. */
  reopenClosed: (entryId?: string) => void;
  reconnectAll: () => void;
  handleFor: (id: string) => TabHandle | null | undefined;
}

interface EmptyPaneApi {
  freeTabs: Tab[];
  newTabOptions: NewTabOption[];
  pickTab: (splitTabId: string, paneId: string, tabId: string) => void;
  pickHost: (
    splitTabId: string,
    paneId: string,
    host: Host,
    pick: PickHostTarget,
  ) => void;
  openType: (splitTabId: string, paneId: string, type: string) => void;
  closePane: (splitTabId: string, paneId: string) => void;
}

export interface ShellSplit {
  active: SplitTab | null;
  /** The pane each on-screen tab sits in, for the active split only. */
  paneIdByTabId: Map<string, string>;
  focusedPaneId: string | null;
  summaries: SplitSummary[];
  activeFull: boolean;
  handleAction: (action: TabSplitAction) => void;
  viewActions: (splitTabId: string) => SplitViewActions;
  emptyPane: EmptyPaneApi;
  /**
   * Shows a host tool in a pane of the active split and keeps the split:
   * the pane already shows it, a free tab of it moves in, or a new one
   * opens there (with `action` when the tool has one).
   */
  showTool: (
    paneId: string,
    host: Host,
    pick: PaneToolPick,
    action?: HostActionDef,
  ) => void;
  /** The next tab opened in the next few seconds fills the focused pane. */
  aimFocusedPane: () => void;
}

interface ShellHosts {
  list: Host[];
  tree: HostFolder | null;
  loading: boolean;
  loaded: boolean;
  reload: () => Promise<void>;
  edit: (host: Host) => void;
}

export interface ShellPalette {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  setOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
}

interface ShellSettingsProps {
  username: string;
  isAdmin: boolean;
  onLogout: (options?: { manual?: boolean }) => void;
  userPrefs: UserPreferences;
  onPrefsChange: (updates: Partial<UserPreferences>) => void;
  onOpenHostTab: (host: Host) => void;
}

/** Everything the shell knows and can do, minus drawing it. */
export interface ShellController {
  username: string;
  isAdmin: boolean;
  isMobile: boolean;
  isElectron: boolean;
  pluginsSettled: boolean;
  logout: (options?: { manual?: boolean }) => void;
  tabs: ShellTabs;
  split: ShellSplit;
  hosts: ShellHosts;
  regions: ShellRegions;
  palette: ShellPalette;
  fullscreen: { active: boolean; toggle: () => void };
  /** One stable bag that forwards to the latest shell, for tabs and plugins. */
  callbacks: TabShellCallbacks;
  /** Same, but closes the sidebar on mobile after opening a tab. */
  panelCallbacks: TabShellCallbacks;
  settings: ShellSettingsProps;
  /** Where the main area's confirm is captured, see ShellConfirmCapture. */
  confirmRef: MutableRefObject<
    ((options: ConfirmOptions) => Promise<boolean>) | null
  >;
  /** Refits every visible terminal, e.g. after a pane resize ends. */
  resizeAllTerminals: () => number;
}
