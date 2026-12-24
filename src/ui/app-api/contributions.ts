import type { IconComponent, PluginHostRecord } from "./hosts.js";
import type { PluginTabRecord, ShellApi } from "./shell.js";
import type { ComponentType, Ref } from "react";

// ---------------------------------------------------------------------------
// Registrations
// ---------------------------------------------------------------------------

export interface RailItemContribution {
  /** Must be declared in manifest contributes.tabs or contributes.panels. */
  id: string;
  icon: IconComponent;
  titleKey: string;
  /** "panel" opens the left sidebar, "tab" opens a tab. Default "panel". */
  kind?: "panel" | "tab";
  /** Users may hide it from Appearance > Sidebar > Navigation. Default true. */
  hideable?: boolean;
  /**
   * Stays visible in the Simple interface preset, which hides every other
   * plugin rail item. For the one or two things a new user reaches for.
   */
  simplePreset?: boolean;
  /** Can also open as a full-width tab. */
  promotable?: boolean;
  /** Can open in the right dock. */
  rightDockable?: boolean;
  /** Shown on the mobile bar's primary row. */
  mobilePrimary?: boolean;
  /** Desktop app only. */
  electronOnly?: boolean;
  separatorAfter?: boolean;
  /**
   * Which band of the rail it sits in: things you keep (objects), things you
   * do (tools) or the instance itself (system). Default "tools".
   */
  group?: "objects" | "tools" | "system";
  /** Hidden without being unregistered, e.g. while a feature is switched off. */
  hidden?: boolean;
  /**
   * A permission the user needs to see the item at all, usually one of the
   * plugin's own short names. The rail, the mobile bar, the palette and the
   * Navigation toggles all leave it out otherwise.
   */
  permission?: string;
  /** Place it after this rail id rather than at the end. */
  after?: string;
  /** Lower sorts first among plugin items. */
  order?: number;
  /**
   * "footer" puts it at the bottom of the rail, above the user's profile,
   * for something always at hand like an inbox. Default "main".
   */
  placement?: "main" | "footer";
  /**
   * A hook the rail calls to show a count on the icon, e.g. unread alerts.
   * Zero or nothing shows no badge.
   */
  useBadge?: () => number | null | undefined;
  /**
   * A hook for a small status dot on the icon: "ok" (green), "warning" or
   * "error". Nothing shows no dot. Layouts from Termix 26.10.6 draw it.
   */
  useStatus?: () => "ok" | "warning" | "error" | null | undefined;
}

export interface PanelProps {
  /**
   * The command-target tab (see TabOptions.commandTarget) the user is working
   * in: the active one, else the one focused last. For panels that act on it.
   */
  targetTab?: PluginTabRecord;
  /** Whether the panel is the one currently shown. */
  active: boolean;
  shell: ShellApi;
  /**
   * Tells the shell the panel is editing, which widens the sidebar. "wide"
   * widens it further for tables. InlineView does this on its own.
   */
  setEditing: (editing: boolean | "wide") => void;
  /** Type of the focused tab, if any. */
  activeTabType?: string;
  /** Where the panel is rendered. */
  placement: "left" | "right" | "tab";
  /** Data the tab was opened with, like a job link's. Only for placement tab. */
  tabData?: Record<string, unknown>;
}

export interface PanelOptions {
  /** Keep the panel mounted after the user switches away. */
  keepMounted?: boolean;
}

/**
 * What a session tab hands the shell through `handleRef`, so split view, tab
 * close and reconnect-all can drive it without knowing what kind it is.
 */
export interface TabHandle {
  focus?: () => void;
  fit?: () => void;
  reconnect?: () => void;
  /** Start a manual reconnect only when disconnected and idle; return whether it started. */
  reconnectIfDisconnected?: () => boolean;
  disconnect?: () => void;
  isConnected?: () => boolean;
  /** True while connecting, so the status bar says so instead of disconnected. */
  isConnecting?: () => boolean;
  /** Calls back when the connection changes, so the status bar updates at once. */
  subscribeConnection?: (listener: () => void) => () => void;
  sendInput?: (data: string) => void;
  paste?: (text: string) => void;
  /** Repaint only. The shell calls it every time the tab becomes active. */
  refresh?: () => void;
  notifyResize?: () => void;
  /** Asked before the tab closes; resolve false to keep it open. */
  confirmClose?: () => boolean | Promise<boolean>;
  [key: string]: unknown;
}

export interface TabProps {
  tab: PluginTabRecord;
  host?: PluginHostRecord;
  /** The host in the shape the connection APIs take. */
  sshHost?: Record<string, unknown>;
  label: string;
  isVisible: boolean;
  /** The pane the user is working in, or the active tab outside a split. */
  isFocusedPane: boolean;
  /**
   * Shown in a split pane next to other tabs. The shell moves focus between
   * panes itself, so a tab should not grab focus on its own while this is set.
   */
  inSplit?: boolean;
  /** Forward to a component exposing `refresh()` or `disconnect()`. */
  handleRef: Ref<unknown>;
  shell: ShellApi;
}

export interface StandaloneViewProps {
  hostId?: string;
  view: string;
  params: URLSearchParams;
}

export interface TabOptions {
  icon?: IconComponent;
  /** Label for singleton tabs and anywhere the type is named. */
  titleKey?: string;
  /** Needs a host; renders `noHostMessageKey` without one. */
  requiresHost?: boolean;
  noHostMessageKey?: string;
  /** Reopened after login. */
  persistent?: boolean;
  /** One tab of this type at a time, keyed by type. */
  singleton?: boolean;
  /** Reopening a tab for this host delivers the new data to its existing view. */
  reuseByHost?: boolean;
  /** A live session: asks before closing and can be refreshed. */
  session?: boolean;
  /** Restorable without a host. */
  hostless?: boolean;
  /** Decides whether a saved tab for this host may be restored. */
  restore?: (host: PluginHostRecord) => boolean;
  /** Recent-activity types that open this tab. */
  activityTypes?: string[];
  /** Rendered for `?view=<type>` full-screen links. */
  standalone?: ComponentType<StandaloneViewProps>;
  /** Extra `?view=` names that also open `standalone`. */
  standaloneViews?: string[];
  /**
   * `?view=` names that open the whole app in a browser instead of a
   * full-screen page: after a sign-in when needed, the app opens this tab
   * with `data.viewLink` (ViewLinkTabData) and drops the link from the
   * address. The desktop app still shows `standalone`. Termix 26.12.1.
   */
  appViews?: string[];
  /** Wrap in the readable-width frame used by panels opened as tabs. */
  panelFrame?: boolean;
  /** False keeps the tab out of saved layouts and workspaces. Default true. */
  inLayouts?: boolean;
  /**
   * Its session takes typed commands: the history, macros and SSH tools
   * panels act on the one focused last.
   */
  commandTarget?: boolean;
  /** Paints its own background, so the shell leaves its frame transparent. */
  ownBackground?: boolean;
  /** Every open is a new tab, labelled "<title> (2)" and so on. */
  multiInstance?: boolean;
  /** Warms the tab's code before it is opened. */
  preload?: () => Promise<unknown>;
}

/**
 * The host form a section reads. Each section reads its own fields, plugins
 * add fields core does not know, and quick connect passes only a few.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- no one type fits every section
export type HostSectionForm = any;

export interface HostEditorSectionProps {
  form: HostSectionForm;
  setField: (key: string, value: unknown) => void;
  /** Sets several fields at once, computed from the latest form. */
  updateForm: (
    patch: (form: Record<string, unknown>) => Record<string, unknown>,
  ) => void;
  host?: PluginHostRecord;
  credentials?: unknown[];
  /** Set while an admin edits another user's host from the admin panel. */
  adminTargetUserId?: string;
  /** Which connection protocols are switched on for this host. */
  protocols: Record<string, boolean>;
  /**
   * "defaults" while the editor sets a level of host defaults (server, user
   * or folder) rather than one host. There is no `host` then, and the form
   * holds the defaults. Only a section registered with `defaults: true` is
   * shown in that mode.
   */
  mode?: "host" | "defaults";
  /**
   * False in the simple host editor. Show only the settings most hosts
   * change then, and the rest once it is true. Undefined on cores before
   * 26.11.2, which have no simple editor: treat that as true.
   */
  advanced?: boolean;
}

export interface HostEditorSectionContribution {
  id: string;
  /** "top" sits in the main tab strip, "ssh" under the SSH group. */
  group: "top" | "ssh";
  titleKey: string;
  icon?: IconComponent;
  /**
   * Position among the group's tabs, core ones included. Top: General 0,
   * SSH 10. SSH group: General 0, Terminal 10, Tunnels 20, Files 60.
   */
  order?: number;
  /** Whether to offer the tab, from the host's enabled protocols. */
  visible?: (protocols: Record<string, boolean>) => boolean;
  /**
   * Also shown in the host defaults editor. Only for a section whose fields
   * are this plugin's host settings kept on the form, and that makes no
   * calls about one particular host. Off by default. "only" shows it in the
   * defaults editor and never for a host.
   */
  defaults?: boolean | "only";
  /**
   * Also shown in the simple host editor, for settings most hosts change.
   * Off by default, so the section waits for Advanced. The component gets
   * `advanced: false` there and can hold back its rarer fields.
   */
  simple?: boolean;
  component: ComponentType<HostEditorSectionProps>;
}

export interface HostActionContribution {
  id: string;
  titleKey: string;
  icon: IconComponent;
  /**
   * "connect" is a way to open a session (terminal, remote desktop) and is offered as a
   * host's default action by priority. "open" opens a tool for the host.
   */
  kind: "connect" | "open";
  /** Higher wins when choosing a host's default connect action. */
  priority?: number;
  /** Opened with shell.openTab when `run` is absent. */
  tabType?: string;
  when: (host: PluginHostRecord) => boolean;
  run?: (host: PluginHostRecord, shell: ShellApi) => void;
  /** Shows a quick button on the host row. Default true. */
  tray?: boolean;
  /** `?view=` name for "Copy link". */
  copyUrlView?: string;
  /** Where a host overview (the dashboard's host status list) sends a click. */
  overview?: boolean;
  /**
   * Offered as a button in Quick Connect, next to the default connect button,
   * for an address that is never saved. Opens tabType.
   */
  quickConnect?: boolean;
  /**
   * Position in the host row. Core: Files 20, Tunnel 40, Tmux 70. Connect
   * actions default to 100 and sit after a separator.
   */
  order?: number;
  /** A label worked out per host, e.g. a single endpoint's name. */
  label?: (host: PluginHostRecord) => string | undefined;
  /** Several targets: two or more become a picker, one runs directly. */
  items?: (host: PluginHostRecord) => {
    id: string;
    label: string;
    run: (host: PluginHostRecord, shell: ShellApi) => void;
  }[];
}
