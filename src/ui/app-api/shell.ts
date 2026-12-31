import type { PluginHostRecord, Disposer } from "./hosts.js";
import type { ComponentType } from "react";

/** An open tab as the shell holds it. `data` is the plugin's own payload. */
export interface PluginTabRecord {
  id: string;
  type: string;
  label: string;
  host?: PluginHostRecord;
  data?: Record<string, unknown>;
  /** Stable across restores, for a session tab to reattach by. */
  instanceId?: string;
  /** A backend session a session tab should reattach to. */
  restoredSessionId?: string | null;
  [key: string]: unknown;
}

interface OpenTabOptions {
  label?: string;
  /** Open a second tab even when one for this host and type exists. */
  forceNewTab?: boolean;
  /** Plugin payload, stored on the tab and restored with it. */
  data?: Record<string, unknown>;
}

/** A saved arrangement of tabs, used by workspaces. Opaque to plugins. */
interface ShellLayout {
  version: number;
  [key: string]: unknown;
}

/** What a plugin may ask of the shell. */
/** Fields a plugin can fill in when it opens the host editor. */
export interface HostDraft {
  folder?: string;
  name?: string;
  ip?: string;
  port?: number;
  username?: string;
  authType?: string;
}

export interface ShellApi {
  openTab: (
    host: PluginHostRecord | null,
    type: string,
    options?: OpenTabOptions,
  ) => void;
  openSingletonTab: (type: string, options?: OpenTabOptions) => void;
  /**
   * Connects to a host the way clicking it in the host list does: its
   * default connection, or `type` when given.
   */
  connectHost: (host: PluginHostRecord, type?: string) => void;
  closeTab: (tabId: string) => void;
  renameTab: (tabId: string, label: string) => void;
  /** Saves a quick-connect tab's host as a real host. Absent in some shells. */
  saveQuickConnect?: (
    tab: PluginTabRecord,
    host: PluginHostRecord,
  ) => Promise<void>;
  /**
   * Opens the host editor for a new host with these fields filled in. The
   * user reviews and saves it. Absent in some shells.
   */
  openHostEditor?: (draft?: HostDraft) => void;
  /** Opens the editor of a saved host. Termix 26.10.6+, absent in some shells. */
  editHost?: (hostId: number) => void;
  /** Opens a rail view in the left sidebar. */
  openRailView: (id: string) => void;
  /** Closes a rail view wherever it is shown. */
  closeRailView: (id: string) => void;
  /**
   * Asks a yes or no question over the main area, for code that runs outside
   * a panel or tab (a keybinding, a toolbar action). Inside one, prefer
   * useConfirm from @termix-ssh/plugin-sdk/ui, which asks over that surface.
   */
  confirm?: (options: ConfirmRequest) => Promise<boolean>;
}

export interface DeepLinkEvent {
  url: string;
  source: "os-scheme" | "command-line";
}

export interface ConfirmRequest {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button. Defaults to true. */
  destructive?: boolean;
}

export interface TabsApi extends Pick<
  ShellApi,
  "openTab" | "openSingletonTab" | "connectHost" | "closeTab" | "openRailView"
> {
  /** The current tabs and split layout, or null before the shell mounts. */
  getLayout: () => ShellLayout | null;
  /**
   * Replaces the open tabs with a saved layout. `name` labels a restored
   * split. Resolves with the tabs that could not be reopened, e.g. because
   * their host was deleted.
   */
  applyLayout: (
    layout: ShellLayout,
    options?: { name?: string },
  ) => Promise<{ skipped: string[] }>;
  /** Called whenever tabs open, close or move. */
  onChange: (listener: () => void) => Disposer;
  /** Called once the shell has restored its tabs after login. */
  onReady: (listener: () => void) => Disposer;
}

// ---------------------------------------------------------------------------
// Layouts (plugin API 1.4)
// ---------------------------------------------------------------------------

/**
 * A whole-app layout. Core renders the chosen one inside its providers and an
 * error boundary; everything it shows comes from useShell(). Declare it in
 * manifest contributes.layouts and add the ui:layout capability.
 */
export interface LayoutContribution {
  id: string;
  /** Your own i18n key or plain text, the same as the manifest's label. */
  label: string;
  component: ComponentType;
  /** Shown on phones and narrow windows. The desktop app never uses it. */
  mobileComponent?: ComponentType;
  /** Theme to start with when nobody chose one. */
  defaultTheme?: string;
}

/** A tab as a layout sees it. Splits are tabs too, with a `split` field. */
export interface ShellTabState extends PluginTabRecord {
  instanceId: string;
  customLabel?: string;
  /** Set while the tab sits in a split pane. */
  parentSplitTabId?: string;
  openedAt?: number;
}

/** What a dock region shows and how it is sized, in Normal-size pixels. */
interface ShellDockState {
  view: string | null;
  open: boolean;
  width: number;
  dragging: boolean;
  setView: (view: string | null) => void;
  setWidth: (width: number) => void;
  /** Starts a drag from the dock's edge, from a mousedown. */
  startResize: (event: { clientX: number; preventDefault: () => void }) => void;
  resetWidth: () => void;
}

/** The live shell: state and actions, nothing drawn. Read with useShell(). */
export interface ShellController {
  tabs: {
    list: ShellTabState[];
    /** What a tab bar shows: tabs not sitting in a split. */
    topLevel: ShellTabState[];
    activeId: string;
    /** True once saved tabs were restored after login. */
    ready: boolean;
    /** The user turned on tab numbers. */
    showNumbers: boolean;
    setActive: (id: string) => void;
    reorder: (topLevel: ShellTabState[]) => void;
    close: (id: string) => Promise<void>;
    rename: (id: string, label: string) => void;
    /** Reconnects or reloads a session tab. */
    refresh: (id: string) => void;
    reconnectAll: () => void;
    openSingleton: (type: string) => string | undefined;
  };
  split: {
    /** The split shown now, or null. */
    activeId: string | null;
    focusedPaneId: string | null;
    /** Every split with its panes, for a split menu. */
    summaries: Array<{
      id: string;
      label: string;
      full: boolean;
      panes: Array<{
        id: string;
        index: number;
        tabId: string | null;
        label: string | null;
      }>;
    }>;
    activeFull: boolean;
    /** Split a tab, apply a preset, unsplit, add to a pane. */
    handleAction: (action: Record<string, unknown> & { kind: string }) => void;
  };
  hosts: {
    list: PluginHostRecord[];
    loading: boolean;
    loaded: boolean;
    reload: () => Promise<void>;
  };
  regions: {
    left: ShellDockState & { view: string };
    right: ShellDockState;
    /** What a rail click does: toggles or switches the left dock. */
    railClick: (view: string) => void;
    openInRightDock: (view: string) => void;
    toggleRightDock: () => void;
  };
  palette: { isOpen: boolean; open: () => void; close: () => void };
  fullscreen: { active: boolean; toggle: () => void };
  /** The same callbacks tabs and panels get. */
  actions: ShellApi;
  env: {
    isMobile: boolean;
    isElectron: boolean;
    user: { username: string; isAdmin: boolean };
    permissions: string[];
    branding: {
      appName: string | null;
      tagline: string | null;
      logo: string | null;
    };
  };
  /** Core registries, as hooks a layout calls while rendering. */
  registries: {
    useRailItems: () => ReadonlyArray<{ id: string } & Record<string, unknown>>;
    usePanels: () => ReadonlyArray<{ id: string } & Record<string, unknown>>;
    useTabTypes: () => ReadonlyArray<{ id: string } & Record<string, unknown>>;
    useDashboardCards: () => ReadonlyArray<
      { id: string } & Record<string, unknown>
    >;
  };
  logout: (options?: { manual?: boolean }) => void;
}

/** What app.requestSettingsChange asks the person to save. */
export interface SettingsChangeRequest {
  /** The plugin whose settings change. It may be this plugin or another one. */
  plugin: string;
  /** "admin": install-wide, needs admin.plugins.manage. "user": the person's own. */
  scope: "admin" | "user";
  /**
   * Field key to new value, as the settings PUT route takes them. With
   * `edits`, at most 50 keys in both together, and a key in only one of them.
   */
  values?: Record<string, unknown>;
  /**
   * Field key to list edit, for a `list`, `multiselect` or `json` field
   * whose value is a list: core adds the items that are not there and removes
   * the ones that are, items compared as JSON. The server makes the edit on
   * the value it has when it saves, so an item someone added meanwhile stays.
   * The result's `values` leaves these keys out. Check
   * `app.settingsChangeFeatures?.listEdits` first: an older core refuses a
   * request without `values`.
   */
  edits?: Record<string, { add?: unknown[]; remove?: unknown[] }>;
  /** Why, in this plugin's words. The prompt shows it as coming from this plugin. */
  reason?: string;
}

/**
 * The answer to app.requestSettingsChange. `ok` is true once core saved
 * every value; `values` then holds the asked keys as core keeps them, with
 * secrets as `{ set }`. `cancelled`: the person said no and nothing changed.
 * `errors`: core's words for each key it refused. `error`: why the whole
 * request failed, such as no such plugin or no permission to read its
 * settings.
 */
export interface SettingsChangeResult {
  ok: boolean;
  cancelled?: boolean;
  values?: Record<string, unknown>;
  errors?: Record<string, string>;
  error?: string;
}
