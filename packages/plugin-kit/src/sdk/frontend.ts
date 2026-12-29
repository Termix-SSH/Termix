/**
 * The frontend contract: what a plugin's frontend entry receives, and the
 * hooks its components use.
 *
 * A plugin frontend is `src/frontend/index.tsx` exporting `activate(app)` and
 * optionally `deactivate()`. Everything it contributes goes through `app`, and
 * everything registered there is removed when the plugin is disabled, without
 * a page reload.
 *
 * This module has no runtime dependencies. The hooks delegate to a host that
 * core installs at startup (`__setPluginHost`), because React, i18next and the
 * shell's state all live in core and must be one instance across the shell
 * and every plugin bundle.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { ComponentType, ReactNode, Ref } from "react";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import type { HostSshOptions } from "./ssh-options.js";
export type { HostSshOptions, HostIpFamily } from "./ssh-options.js";

export type Disposer = () => void;

/** A Lucide icon or anything with the same props. */
export type IconComponent = ComponentType<{
  className?: string;
  size?: number | string;
  strokeWidth?: number | string;
}>;

/**
 * A host as the shell hands it to a plugin. Every field is listed here and
 * core builds the record field by field, so a plugin cannot come to depend on
 * a core column that is not part of this contract. A plugin's own host
 * settings are in `pluginSettings[<plugin id>]`.
 */
export interface PluginHostRecord {
  id: string;
  name: string;
  ip: string;
  port: number;
  username?: string;
  folder?: string;
  tags?: string[];
  pin?: boolean;
  notes?: string;
  /** The user's own name and value pairs (rack, owner, ticket link). */
  customFields?: { name: string; value: string }[];
  /** Stable across a desktop and the server it syncs with. */
  syncId?: string | null;
  /** Sub-host nesting: the host this one is organized under. */
  parentHostId?: string | null;
  authType?: string;
  credentialId?: string | number | null;
  overrideCredentialUsername?: boolean;
  /** Whether the host has a saved SSH password. The value never reaches plugins. */
  hasPassword?: boolean;
  /** Whether the host has a saved sudo password. The value never reaches plugins. */
  hasSudoPassword?: boolean;
  /** "ssh", or the id of the plugin protocol a host without SSH uses. */
  connectionType?: string;
  /** Desktop app: where connections to this host start from. */
  connectionOrigin?: "local" | "remote" | null;
  enableSsh?: boolean;
  sshPort?: number;
  jumpHosts?: { hostId: string | number }[];
  statusCheckEnabled?: boolean;
  /** Seconds between status checks; null follows the global setting. */
  statusCheckInterval?: number | null;
  /** Keepalive, legacy algorithms, agent and environment options. */
  sshOptions?: HostSshOptions | null;
  /**
   * This plugin's own host settings, under its id, secrets redacted. Another
   * plugin's settings never appear here; ask that plugin through an action.
   */
  pluginSettings?: Record<string, Record<string, unknown>>;
  /** Each declared protocol's login, secrets left out. */
  protocolAuth?: Record<string, HostProtocolAuthSummary>;
  /** Set on a Quick Connect host, which is never saved. */
  quickConnectLogin?: QuickConnectLogin;
  /** Quick Connect only: core can save this host as it is. */
  quickConnectSavable?: boolean;
  /** Assigned when a host is opened in a tab; tells duplicate tabs apart. */
  instanceId?: string;
  /** Core's status: "online" when the host answers. */
  status?: "online" | "reachable" | "offline" | "unknown";
  online?: boolean;
  /** Someone else owns this host and shared it with the user. */
  isShared?: boolean;
  permissionLevel?: "connect" | "view" | "edit" | "manage";
  sharedExpiresAt?: string;
  ownerUsername?: string;
  /**
   * A shared host's login per protocol ("ssh" or a plugin protocol): whether
   * the owner shared theirs, and the recipient's own credential if they had
   * to pick one.
   */
  authOverrides?: Partial<Record<string, HostAuthOverrideSummary>>;
  /** A read-only copy of a host shared with the linked account. */
  sharedCopy?: boolean;
  /** Desktop only: kept on this device, never synced to the server. */
  localOnly?: boolean;
}

export interface HostAuthOverrideSummary {
  credentialId?: number | string;
  required: boolean;
  ownerAuthShared: boolean;
}

/** The protocol login a Quick Connect host carries, in plain text. */
export interface QuickConnectLogin {
  protocol: string;
  username?: string;
  password?: string;
  /** "domain" when the protocol's Quick Connect entry shows that field. */
  fields?: Record<string, string>;
  /**
   * A saved credential the protocol plugin resolves on the server with
   * ctx.credentials.resolveLogin, instead of username and password. Its
   * secret never reaches the browser. Termix 26.11.3.
   */
  credentialId?: number;
  /**
   * Start the session without the user's input, for a protocol plugin that
   * supports it (Remote Desktop 1.4.3). Only ever turns input off.
   */
  viewOnly?: boolean;
}

/** "direct" (a username and password), "credential" (a saved one) or "none". */
export type HostProtocolAuthType = "direct" | "credential" | "none";

/** A host's login for a protocol a plugin declares, as the host API returns it. */
export interface HostProtocolAuthSummary {
  authType: HostProtocolAuthType;
  /** Left out for a shared recipient at connect level. */
  credentialId?: number | null;
  username?: string | null;
  /** The declared non-secret credential fields. */
  fields?: Record<string, string>;
  /** Owner only. */
  hasPassword?: boolean;
  /** Owner only: the secret credential fields that hold a value. */
  secretFieldKeys?: string[];
}

/**
 * One protocol's login in the host editor form (`form.protocolAuth[id]`).
 * Core sends it with the host; `password` and secret fields hold
 * HOST_PROTOCOL_SECRET_KEPT while the saved value is left alone.
 */
export interface HostProtocolAuthForm {
  authType: HostProtocolAuthType;
  credentialId: string;
  username: string;
  password: string;
  fields: Record<string, string>;
}

/** Stands in for a saved protocol secret the editor has not changed. */
export const HOST_PROTOCOL_SECRET_KEPT = "existing_protocol_secret";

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

export interface OpenTabOptions {
  label?: string;
  /** Open a second tab even when one for this host and type exists. */
  forceNewTab?: boolean;
  /** Plugin payload, stored on the tab and restored with it. */
  data?: Record<string, unknown>;
}

/** A saved arrangement of tabs, used by workspaces. Opaque to plugins. */
export interface ShellLayout {
  version: number;
  [key: string]: unknown;
}

/** What a plugin may ask of the shell. */
/** Fields a plugin can fill in when it opens the host editor. */
export interface HostDraft {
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
export interface ShellDockState {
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

/** `tab.data.viewLink` of a tab a `?view=` link opened (TabOptions.appViews). */
export interface ViewLinkTabData {
  /** The link's `view`. */
  view: string;
  /** The link's other query parameters. */
  params: Record<string, string>;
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

export interface HostEditorSectionProps {
  // The editor form is a plain object; a section reads the fields it owns.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- published type, plugins read fields off it
  form: any;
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

/**
 * A connection protocol next to SSH, shown as a switch in the host editor's
 * General tab and in host filters and Quick Connect. Its switch and port are
 * this plugin's own host settings (declare both in contributes.settings.host).
 */
export interface HostProtocolContribution {
  id: string;
  /** Boolean host setting that turns the protocol on. */
  settingKey: string;
  /** Number host setting holding the port. */
  portKey?: string;
  defaultPort: number;
  titleKey: string;
  descriptionKey?: string;
  /** Added to the host editor's connection origin help while the protocol is on. */
  connectionOriginNoteKey?: string;
  icon: IconComponent;
  order?: number;
  /** Offer it in Quick Connect, optionally with a domain field. */
  quickConnect?: { showDomain?: boolean };
}

export interface HostRowContribution {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  component: ComponentType<{ host: PluginHostRecord }>;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

/** A problem shown as the host row's status dot. */
export interface HostDot {
  tone: "bad" | "warn";
  label: string;
}

/** How a data value is colored. "default" uses the accent. */
export type DataTone = "default" | "good" | "warn" | "bad" | "muted";

/** The kinds of data value the shell can draw. */
export type DataShape = "bars" | "stat" | "badge" | "dot" | "text" | "icon";

/**
 * How a badge is drawn: "outline" (the default), "filled" in its color, or
 * "icon" with only the icon and the label as its tooltip. Termix 26.11.3.
 */
export type DataBadgeVariant = "outline" | "filled" | "icon";

export interface DataBar {
  label: string;
  /** 0 to 1, or null when not known. Bars warn from 0.7 and turn bad from 0.9 unless a tone is given. */
  value: number | null;
  tone?: DataTone;
  /** Short text after the percent, like "2/8 GiB". */
  detail?: string;
}

export interface DataStat {
  label: string;
  value: string | number | null;
  unit?: string;
  tone?: DataTone;
  tooltip?: string;
}

/**
 * A small value the shell draws for a plugin: usage bars, numbers, a badge,
 * a dot or a line of text. Plain JSON only. `actionId` must be one of the
 * plugin's own actions; it runs with the row's context on click. Plugin API
 * 2.6.
 */
export type DataValue =
  | { shape: "bars"; items: DataBar[] }
  | { shape: "stat"; items: DataStat[] }
  | {
      shape: "badge";
      label: string;
      tone?: DataTone;
      tooltip?: string;
      actionId?: string;
      /** A Lucide icon name, like "KeyRound". Termix 26.11.3. */
      icon?: string;
      /**
       * A color as #rgb or #rrggbb, used instead of the tone. The shell mixes
       * it with the theme so it stays readable. Termix 26.11.3.
       */
      color?: string;
      variant?: DataBadgeVariant;
    }
  | { shape: "dot"; tone: DataTone; label: string }
  | {
      shape: "text";
      text: string;
      tone?: DataTone;
      tooltip?: string;
      actionId?: string;
      /** A Lucide icon name before the text. Termix 26.11.3. */
      icon?: string;
      /** A color as #rgb or #rrggbb, used instead of the tone. Termix 26.11.3. */
      color?: string;
    }
  | {
      /**
       * A host's leading icon, for registerHostIcon. Needs one of icon, image
       * or text. Termix 26.12.0.
       */
      shape: "icon";
      /** A Lucide icon name, like "Server". */
      icon?: string;
      /**
       * A data: URL of a PNG, JPEG, GIF, WebP or SVG picture, base64, up to
       * 64 KB. Links to other sites are dropped.
       */
      image?: string;
      /** Up to 3 characters, drawn when there is no icon or image. */
      text?: string;
      /** A color as #rgb or #rrggbb for the icon or text. */
      color?: string;
      tooltip?: string;
      /** A small mark in the corner, like a state. */
      corner?: { icon?: string; tone?: DataTone; color?: string };
    };

/** What a data hook returns: one value, several drawn in order, or null for nothing. */
export type DataResult = DataValue | DataValue[] | null | undefined;

export interface HostBadgeContribution {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  /**
   * Drawn as is on the row. In-page plugins only; prefer `useValue`, which
   * also works from a frame.
   */
  component?: ComponentType<{ host: PluginHostRecord }>;
  /**
   * A hook returning a badge, dot or text value for the host, or null. The
   * shell draws it, so it costs no frame. Plugin API 2.6.
   */
  useValue?: (host: PluginHostRecord) => DataResult;
  /**
   * A hook that returns a problem or null. Core 26.11.1 to 26.12 drew it as a
   * dot on the host row. Core 27.1+ accepts it and draws nothing.
   */
  useDot?: (host: PluginHostRecord) => HostDot | null;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

/**
 * Something drawn for one host from plain values. `useValue` returns the
 * value (Plugin API 2.6); `component` is for in-page plugins only and is
 * refused in a frame.
 */
export interface HostDataContribution {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  useValue?: (host: PluginHostRecord) => DataResult;
  component?: ComponentType<{ host: PluginHostRecord }>;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

/** The dot that shows a host's status on its row: a dot, badge or text value. */
export type HostStatusIndicatorContribution = HostDataContribution;

/**
 * A host's leading icon: `useValue` returns an `{ shape: "icon" }` value or
 * null. Layouts draw it left of the host's name; the first plugin by order
 * with a value wins. Works from a frame. Termix 26.12.0.
 */
export interface HostIconContribution {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  useValue: (host: PluginHostRecord) => DataResult;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

/** A control in the host editor's toolbar: a badge or text value, clickable with `actionId`. */
export type HostEditorToolbarItemContribution = HostDataContribution;

/** Something inside a host, like a container or a guest, listed under it in a host tree. */
export interface HostTreeChild {
  /** Unique within this plugin's list for the host. */
  id: string;
  label: string;
  /** A short second line, like an image or an IP. */
  detail?: string;
  kind?: "container" | "vm" | "lxc" | "pod" | "other";
  state?: "running" | "stopped" | "paused" | "unknown";
  /** The tab a click opens on the parent host. */
  tabType: string;
  /** Passed as the tab's data, so the tab can show this item. Plain JSON only. */
  data?: Record<string, unknown>;
}

export interface HostTreeChildrenResult {
  items: HostTreeChild[];
  loading?: boolean;
  error?: string;
}

/**
 * Lists what lives inside a host for layouts that draw a host tree. The hook
 * only runs while a layout shows the host expanded, so it may load data.
 * Works from a frame. Plugin API 2.9, core 26.11.3.
 */
export interface HostTreeChildrenContribution {
  id: string;
  /** A heading for the group when the tree shows one. */
  titleKey?: string;
  when: (host: PluginHostRecord) => boolean;
  useChildren: (host: PluginHostRecord) => HostTreeChildrenResult | null;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

export interface HostSectionProps {
  host: PluginHostRecord;
  isVisible: boolean;
  shell: ShellApi;
}

export interface HostSectionContribution {
  /** Declare it in manifest contributes.hostSections too. */
  id: string;
  titleKey: string;
  /** Lower sorts first. */
  order?: number;
  when?: (host: PluginHostRecord) => boolean;
  component: ComponentType<HostSectionProps>;
}

export interface HostContextMenuItemContribution {
  id: string;
  titleKey: string;
  icon?: IconComponent;
  when: (host: PluginHostRecord) => boolean;
  run: (host: PluginHostRecord, shell: ShellApi) => void;
}

export interface PaletteEntryContribution {
  id: string;
  titleKey: string;
  icon?: IconComponent;
  keywords?: string[];
  /** "global" entries stand alone, "host" entries appear under a host. */
  scope: "global" | "host";
  when?: (host?: PluginHostRecord) => boolean;
  run: (shell: ShellApi, host?: PluginHostRecord) => void;
}

/** What a palette item's run gets. */
export interface PaletteRunContext {
  /** The command-target tab the user is working in, if any. */
  targetTab?: PluginTabRecord;
  shell: ShellApi;
}

/** One searchable row in a palette group. */
export interface PaletteItem {
  id: string;
  /** Already translated; items are data, not keys. */
  title: string;
  description?: string;
  icon?: IconComponent;
  /** Extra words the search matches. */
  keywords?: string[];
  /** Acts on the command-target tab, so it is greyed out without one. */
  needsTarget?: boolean;
  /** Short text at the row's end, e.g. "Run in terminal". */
  hint?: string;
  run: (context: PaletteRunContext) => void;
}

/**
 * A group of items in the command palette, e.g. the user's snippets. `load`
 * runs each time the palette opens; the palette filters the items by what
 * the user types.
 */
export interface PaletteGroupContribution {
  id: string;
  titleKey: string;
  /** Lower sorts first. */
  order?: number;
  load: () => PaletteItem[] | Promise<PaletteItem[]>;
  /** Show the items before anything is typed. Default false. */
  showWhenEmpty?: boolean;
}

/** A keybinding action's parameter editor in Appearance > Keybindings. */
export interface KeybindingActionEditorProps {
  action: KeybindingAction;
  onChange: (action: KeybindingAction) => void;
}

/** Where a keybinding action runs when the terminal hands it on. */
export interface KeybindingRunContext {
  /** The session the key was pressed in. */
  sessionId?: string;
  host?: {
    ip?: string;
    username?: string;
    port?: number | string;
    name?: string;
  } | null;
  /** Writes raw input to that session. */
  send?: (data: string) => void;
}

/**
 * A keybinding action. `id` is stored as the binding's action.type and must
 * be declared in contributes.keybindingActions, which is what the server
 * validates saved bindings against.
 */
export interface KeybindingActionContribution {
  id: string;
  titleKey: string;
  /**
   * "session" runs while a session tab such as a terminal has focus (the
   * default). "global" runs anywhere in the app.
   */
  scope?: "session" | "global";
  /** Draws the action's parameters in the binding form. */
  editor?: ComponentType<KeybindingActionEditorProps>;
  /** Drawn after the action's name in the binding list, e.g. a warning. */
  summary?: ComponentType<KeybindingActionEditorProps>;
  /** A plugin translation key when the action cannot be saved yet. */
  validate?: (action: KeybindingAction) => string | null;
  /**
   * Runs it. A terminal hands on every bound action it does not handle
   * itself; a global action runs from anywhere.
   */
  run?: (action: KeybindingAction, context: KeybindingRunContext) => void;
}

/** A built-in key the user can rebind in Appearance > Keybindings. */
export interface KeybindingDefaultContribution {
  id: string;
  combo: KeyCombo;
  descriptionKey: string;
}

export interface DashboardCardProps {
  isVisible: boolean;
  shell: ShellApi;
  /** This tile's settings, for cards with `entries`. Empty otherwise. Core 26.11.1+. */
  config?: Record<string, unknown>;
  /** Saves this tile's settings. Keep it small, it is stored in one line. */
  setConfig?: (config: Record<string, unknown>) => void;
  /** True while the user is arranging the dashboard. */
  editMode?: boolean;
}

/** One tile a card with `entries` offers in the dashboard's add list. */
export interface DashboardCardEntry {
  /** Stable within the card, used to mark entries already placed. */
  key: string;
  title: string;
  description?: string;
  /** Group heading in the add list. Defaults to the card title. */
  group?: string;
  kind?: "card" | "chart" | "signal" | "action" | "resource" | "session";
  /** Passed back as `config`. */
  config: Record<string, unknown>;
  defaultSize?: { w: number; h?: number | null };
}

export interface DashboardCardContribution {
  /** Must be declared in manifest contributes.dashboardCards. */
  id: string;
  titleKey: string;
  defaultHeight?: number;
  /** Which column a preset places this card in by default. Defaults to "main". */
  defaultPanel?: "main" | "side";
  /**
   * "framed" draws a titled header over the card, "bare" lets it run edge to
   * edge, for a strip of numbers. Defaults to "framed".
   */
  frame?: "framed" | "bare";
  /** Size on the 12 column dashboard grid when added. Core 26.11.1+. */
  defaultSize?: { w: number; h?: number | null };
  /**
   * Lets the card be placed many times, once per entry, each with its own
   * `config`. Titles come back already translated. Core 26.11.1+.
   */
  entries?: (language: string) => Promise<DashboardCardEntry[]>;
  component: ComponentType<DashboardCardProps>;
}

/**
 * One item in a named list another plugin reads (app.registerExtension). The
 * reading plugin owns the point id and the item shape. Components go under
 * `components` so core can scope them to the registering plugin.
 */
export interface ExtensionContribution {
  id: string;
  /** Set by core to the registering plugin's id; a plugin never sets this itself. */
  pluginId?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each component takes its own props
  components?: Record<string, ComponentType<any>>;
  [key: string]: unknown;
}

export interface SettingsComponentProps {
  pluginId: string;
  values: Record<string, unknown>;
  setValue: (key: string, value: unknown) => void;
  running: boolean;
}

/** What a companion starts with. Read from the plugin's own settings. */
export interface CompanionDefaults {
  /** Open by itself the first time a matching tab shows. */
  open?: boolean;
  side?: "left" | "right" | "bottom";
  /** Pixels of width, or height at the bottom. */
  size?: number;
  /** Show the edge button that opens and closes it. Default true. */
  edgeButton?: boolean;
}

/** A panel a tab type can show beside it, for a picker. */
export interface CompanionInfo {
  /** The id registerCompanionLayout's hidden and order lists use. */
  id: string;
  titleKey: string;
  icon?: IconComponent;
}

/** How a host wants the panel bar beside a tab. */
export interface CompanionLayout {
  /** False removes the bar and its panels. */
  enabled?: boolean;
  /** Where a panel opens until the user moves it. */
  side?: "left" | "right" | "bottom";
  /** Companion ids in bar order. */
  order?: string[];
  /** Companion ids left out. */
  hidden?: string[];
}

export interface CompanionProps {
  /** The tab it sits beside. */
  tab: PluginTabRecord;
  host?: PluginHostRecord;
  /** The host in the shape the connection APIs take. */
  sshHost?: Record<string, unknown>;
  /** The tab's surface handle (see TabHandle), read at call time. */
  getHandle: () => TabHandle | null;
  side: "left" | "right" | "bottom";
  /** False while the tab is in the background or the panel is closed. */
  isVisible: boolean;
  close: () => void;
  setSide: (side: "left" | "right" | "bottom") => void;
}

export interface CompanionOptions {
  icon?: IconComponent;
  titleKey?: string;
  order?: number;
  /** Tab types it applies to. Any tab with a host when empty. */
  tabTypes?: string[];
  when?: (tab: PluginTabRecord, host?: PluginHostRecord) => boolean;
  /**
   * A hook returning the starting state. It runs in the plugin's scope, so it
   * can read the plugin's settings.
   */
  useDefaults?: () => CompanionDefaults;
}

export type ActionHandler = (...args: never[]) => unknown;

export interface ActionSlotDefinition {
  id: string;
  /** Contribution kinds the slot renders: "button", "component", "data". */
  accepts: string[];
  /** For "data": the shapes the owner draws. Others are dropped. */
  shapes?: DataShape[];
  /**
   * For "data": what a row stands for, so contributors know their row key.
   * Draw the slot with DataSlot from @termix-ssh/plugin-sdk/ui.
   */
  rows?: "host" | "tab" | "credential";
  /**
   * How a component from a framed plugin sizes itself in this slot: "inline"
   * as wide and tall as its content (row items, badges), "bar" as wide as its content and as
   * tall as the bar it sits in (tab bar buttons), "content" full
   * width, "fill" the whole box, "overlay" the whole box, see-through and
   * only clickable while the part draws something (prompts over a terminal).
   * Left out, the shell guesses from the id.
   */
  fit?: "inline" | "bar" | "content" | "fill" | "overlay";
}

export interface SlotContribution {
  actionId: string;
  titleKey: string;
  /**
   * Secondary text, for slots that show one. The onboarding.* slots that
   * used it are deprecated: use registerOnboardingStep. The feature and
   * workflow card slots are no longer shown.
   */
  descriptionKey?: string;
  icon?: IconComponent;
  kind?: "button" | "component" | "data" | string;
  /** For kind "component". Receives the slot owner's props. */
  component?: ComponentType<Record<string, unknown>>;
  /**
   * For kind "data": a hook run once per row on screen with the owner's
   * context and the row key (host id or tab id). Return plain values and the
   * shell draws them; in a framed plugin it runs in the background frame, so
   * a row costs no iframe. Context values are plain JSON; a `host` in it is
   * the plugin's own host record, looked up by id. Plugin API 2.6.
   */
  useValue?: (context: Record<string, unknown>, rowKey: string) => DataResult;
  /** Extra condition on top of the action's permission. */
  when?: (context: Record<string, unknown>) => boolean;
  order?: number;
}

export type OnboardingMode = "full" | "partial" | "rerun";

/**
 * Where a plugin step sits in onboarding. "setup" comes right after the
 * appearance steps, for things that need doing before the feature works
 * (like the address of a server it needs). "explore" (the default) comes after
 * that, "security" after the account security step. "start" comes before
 * the appearance steps, for choices that shape how the rest looks. Onboarding is for
 * choices, not for explaining features.
 */
export type OnboardingSection = "start" | "setup" | "explore" | "security";

export interface OnboardingStepProps {
  /**
   * "full" is a new user's first run, "partial" shows only steps they have
   * not seen yet (a plugin installed later, a step whose version went up),
   * "rerun" is the user running setup again from settings.
   */
  mode: OnboardingMode;
  isAdmin: boolean;
  isDesktop: boolean;
  /** Blocks or allows Next. Steps can continue by default. */
  setCanContinue: (ok: boolean) => void;
  /**
   * Runs when Next is pressed, before moving on. Return false to stay on the
   * step (to show an error, say). Pass null to clear it.
   */
  setBeforeNext: (fn: (() => boolean | Promise<boolean>) | null) => void;
  /**
   * False on a first run, which shows before the app shell exists: app.tabs
   * and the shell callbacks do nothing until it is true.
   */
  shellReady: boolean;
}

export interface OnboardingStepContribution {
  /** Unique within the plugin. Lowercase letters, digits and dashes. */
  id: string;
  /**
   * Starts at 1. Raise it when the step changes enough that people who saw
   * it should see it again; they get just this step, not all of onboarding.
   */
  version?: number;
  titleKey: string;
  descriptionKey?: string;
  icon?: IconComponent;
  component: ComponentType<OnboardingStepProps>;
  /** "admin" shows it only to users who can manage plugins. */
  audience?: "all" | "admin";
  /** A permission the user must hold, like registerAction's. */
  permission?: string;
  section?: OnboardingSection;
  order?: number;
  /**
   * Exact place in the flow, 1 to 99, instead of a section. Core steps sit at
   * 10 (plugins), 20, 25, 30 (preset), 40 (appearance) and 90 (security).
   */
  position?: number;
  /**
   * Older step keys this step took over, like "preset". People who already
   * saw one of them are not shown this step again.
   */
  replaces?: string[];
  when?: (context: {
    isAdmin: boolean;
    isDesktop: boolean;
    mode: OnboardingMode;
  }) => boolean;
}

export interface SshAuthEditorProps {
  form: Record<string, unknown>;
  setField: (key: string, value: unknown) => void;
}

export interface SshAuthEditorContribution {
  /** The value stored in the host's authType. */
  authType: string;
  titleKey: string;
  hintKey?: string;
  component?: ComponentType<SshAuthEditorProps>;
}

/** What the login screen hands a login method's UI. */
export interface LoginMethodUIProps {
  methodId: string;
  /** Enabled instances from the server, e.g. one per SSO provider. */
  instances: Array<{ id: string; label: string }>;
  rememberMe: boolean;
  disabled: boolean;
  /** What the user typed in the username field, when there is one. */
  username?: string;
  /**
   * Which page of the login screen this is drawn on, for a button that only
   * belongs on one. Termix 26.11.1+.
   */
  view?: "password" | "external";
  /**
   * Form methods: posts the body to the method's verify endpoint, then the
   * login screen finishes the login or shows the second-factor step.
   */
  submit: (body: Record<string, unknown>, instanceId?: string) => Promise<void>;
  /** Redirect methods: sends the browser (or the system browser) away. */
  startRedirect: (instanceId?: string) => Promise<void>;
  /** Hands a login response from a request the UI made itself. */
  complete: (response: Record<string, unknown>) => Promise<void>;
}

/**
 * A button or form on the login screen. `id` matches the login method the
 * backend registered with ctx.auth.registerLoginMethod; the screen shows it
 * only while the server reports that method as enabled.
 */
export interface LoginMethodContribution {
  id: string;
  titleKey: string;
  icon?: IconComponent;
  /**
   * Only for a plugin whose UI runs in the page. Since Termix 26.11.2 the
   * login screen draws a method from what its backend describes (fields,
   * kind "webauthn"), so a plugin in a frame passes only `enrollment`.
   */
  component?: ComponentType<LoginMethodUIProps>;
  /**
   * "inline" also draws the method under the password form, for a local
   * method people use instead of a password (a passkey). Otherwise it only
   * shows in the list of other sign-in methods.
   */
  placement?: "inline";
  /** Enrolment, shown in Settings > Security (registering a passkey). */
  enrollment?: ComponentType<Record<string, unknown>>;
}

/**
 * How an SSH keyboard-interactive prompt is shown by TOTPDialog: a code field
 * (the default), a password, a menu choice, or a push approval.
 */
export type MFAPromptMode = "totp" | "password" | "menu" | "push";

/** What the second-factor step hands a factor's UI. */
export interface SecondFactorUIProps {
  factorId: string;
  rememberMe: boolean;
  disabled: boolean;
  /** Sends the user's answer; the login screen finishes or shows the error. */
  verify: (body: Record<string, unknown>) => Promise<void>;
  /** Whatever the backend factor's challenge() returns. */
  challenge: () => Promise<unknown>;
  cancel: () => void;
}

export interface SecondFactorContribution {
  /** Matches the id the backend registered with ctx.auth.registerSecondFactor. */
  id: string;
  titleKey: string;
  /**
   * The challenge shown after the first login step, only for a plugin whose
   * UI runs in the page. Otherwise the backend factor's `prompt` says what
   * the shell draws, and a plugin in a frame passes only `enrollment`.
   */
  component?: ComponentType<SecondFactorUIProps>;
  /** Enrolment, shown in Settings > Security. */
  enrollment?: ComponentType<Record<string, unknown>>;
}

/** How to open the serial port the person picks. */
export interface SerialRequestOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: "none" | "even" | "odd";
  /** Limits the picker to these USB devices. */
  filters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
}

/** An open serial port. Bytes only; nothing else about the port is shared. */
export interface SerialPortHandle {
  write: (data: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}

export interface SerialApi {
  /** False when the browser has no Web Serial (Firefox, Safari, mobile). */
  readonly available: boolean;
  /** Null when the person closed the picker without picking a port. */
  request: (
    options: SerialRequestOptions,
    events: { onData: (chunk: Uint8Array) => void; onClose: () => void },
  ) => Promise<SerialPortHandle | null>;
}

/** The subset of axios a plugin uses, rooted at /plugin-api/<id>/. */
export interface PluginApiClient {
  get<T = unknown>(url: string, config?: unknown): Promise<{ data: T }>;
  delete<T = unknown>(url: string, config?: unknown): Promise<{ data: T }>;
  post<T = unknown>(
    url: string,
    body?: unknown,
    config?: unknown,
  ): Promise<{ data: T }>;
  put<T = unknown>(
    url: string,
    body?: unknown,
    config?: unknown,
  ): Promise<{ data: T }>;
  patch<T = unknown>(
    url: string,
    body?: unknown,
    config?: unknown,
  ): Promise<{ data: T }>;
}

export interface PluginWsTarget {
  url: string;
  protocols?: string[];
}

/** Where the frontend runs, for a plugin that behaves differently in the desktop app. */
export interface DesktopApi {
  /** True inside the Termix desktop app. */
  readonly available: boolean;
  /**
   * The remote server the desktop app is connected to for sync, or null
   * outside the desktop app and while it runs standalone.
   */
  remoteServerUrl: () => Promise<string | null>;
  /** Called when the desktop app connects to or leaves a remote server. */
  onRemoteServerChange: (listener: () => void) => Disposer;
}

/** Links into this plugin's docs, from the manifest's docs field. */
export interface DocsApi {
  /** The docs link, or null when the manifest has none. */
  readonly url: string | null;
  /** A page of the docs ("setup"), with an optional anchor. */
  page: (page?: string, anchor?: string) => string | null;
  /** Opens a page in a new tab. Does nothing without a docs link. */
  open: (page?: string, anchor?: string) => void;
}

export interface TermixAppInfo {
  readonly pluginId: string;
  readonly manifest: PluginManifest;
}

/**
 * Registration surface for a plugin frontend. Every `register*` returns a
 * disposer, and anything not disposed by hand is disposed when the plugin is
 * disabled.
 */
/**
 * Where this copy of a plugin API 2 frontend runs. Every frame of the plugin
 * runs activate: one hidden background frame that keeps actions, palette
 * groups, keybindings, badges and overlays, and one frame per view shown.
 * Skip background work (polling, timers) when role is "view".
 */
export interface FrameInfo {
  role: "background" | "view";
  available: true;
}

export interface TermixApp extends TermixAppInfo {
  /**
   * Set when the frontend runs in a sandboxed frame (plugin API 2, Termix
   * 26.11.2 and newer). Undefined when it runs in the page.
   */
  readonly frame?: FrameInfo;
  /**
   * True on anonymous guest pages (a shared-session link). Only plugins with
   * contributes.guest run there, and they should register just what a guest
   * sees: there is no user, so API calls needing a login will fail.
   */
  readonly guest: boolean;
  registerRailItem: (item: RailItemContribution) => Disposer;
  registerPanel: (
    id: string,
    component: ComponentType<PanelProps>,
    options?: PanelOptions,
  ) => Disposer;
  registerTab: (
    type: string,
    component: ComponentType<TabProps>,
    options?: TabOptions,
  ) => Disposer;
  /**
   * A panel that sits beside any host tab the options match (a terminal, a
   * desktop, ...), bound to that tab's host. The user opens, resizes and moves
   * it; the tab keeps running underneath.
   */
  registerCompanion: (
    id: string,
    component: ComponentType<CompanionProps>,
    options?: CompanionOptions,
  ) => Disposer;
  /**
   * Lets a plugin decide, per host, how the panel bar looks on one tab type.
   * Read from the host payload, so it must not call hooks.
   */
  registerCompanionLayout: (
    tabType: string,
    resolve: (host: PluginHostRecord | undefined) => CompanionLayout,
  ) => Disposer;
  /** Opens a companion on a tab, or closes it when it is showing. */
  toggleCompanion: (tab: PluginTabRecord, id?: string) => void;
  registerHostEditorSection: (
    section: HostEditorSectionContribution,
  ) => Disposer;
  registerHostAction: (action: HostActionContribution) => Disposer;
  registerHostProtocol: (protocol: HostProtocolContribution) => Disposer;
  registerHostBadge: (badge: HostBadgeContribution) => Disposer;
  /** Draws a host row's status. A layout renders every registered one. */
  registerHostStatusIndicator: (
    indicator: HostStatusIndicatorContribution,
  ) => Disposer;
  /** Adds a control to the host editor's toolbar. */
  registerHostEditorToolbarItem: (
    item: HostEditorToolbarItemContribution,
  ) => Disposer;
  registerHostContextMenuItem: (
    item: HostContextMenuItemContribution,
  ) => Disposer;
  /**
   * A host's leading icon (see HostIconContribution). Termix 26.12.0; call it
   * as app.registerHostIcon?.(...) if your plugin allows older cores.
   */
  registerHostIcon?: (item: HostIconContribution) => Disposer;
  /**
   * A card on the host page. Core 26.11.1 and newer; call it as
   * app.registerHostSection?.(...) if your plugin allows older cores.
   */
  registerHostSection: (section: HostSectionContribution) => Disposer;
  /**
   * Lists containers, guests and the like under a host in host tree layouts.
   * Core 26.11.3 and newer; call it as app.registerHostTreeChildren?.(...) if
   * your plugin allows older cores.
   */
  registerHostTreeChildren: (
    provider: HostTreeChildrenContribution,
  ) => Disposer;
  registerPaletteEntry: (entry: PaletteEntryContribution) => Disposer;
  registerPaletteGroup: (group: PaletteGroupContribution) => Disposer;
  registerKeybindingAction: (action: KeybindingActionContribution) => Disposer;
  registerKeybindingDefault: (
    binding: KeybindingDefaultContribution,
  ) => Disposer;
  registerDashboardCard: (card: DashboardCardContribution) => Disposer;
  registerExtension: (
    pointId: string,
    extension: ExtensionContribution,
  ) => Disposer;
  /**
   * Every host the user can see, fetched now. Like every host record a plugin
   * gets, `pluginSettings` holds only this plugin's own settings.
   */
  listHosts: () => Promise<PluginHostRecord[]>;
  /** A saved host from the shell's list, or undefined. No request is made. */
  getHost: (hostId: string | number) => PluginHostRecord | undefined;
  registerSettingsComponent: (
    componentId: string,
    component: ComponentType<SettingsComponentProps>,
  ) => Disposer;
  registerAction: (
    id: string,
    handler: ActionHandler,
    options?: {
      permission?: string;
      /**
       * Only this plugin's own frames may run it, even when another plugin
       * lists it in manifest uses. For actions the plugin's frames use to
       * reach each other.
       */
      private?: boolean;
    },
  ) => Disposer;
  declareActionSlot: (slot: ActionSlotDefinition) => Disposer;
  registerSlotContribution: (
    slotId: string,
    contribution: SlotContribution,
  ) => Disposer;
  /**
   * Adds a step to onboarding. New users see it in their first run; people
   * who already finished onboarding see just this step the next time they
   * open Termix (or right away, if they install the plugin mid-session).
   * Needs plugin API 1.1.
   */
  registerOnboardingStep: (step: OnboardingStepContribution) => Disposer;
  invokeAction: (id: string, ...args: unknown[]) => Promise<unknown>;
  /**
   * Offers a component to other plugins and to core by id, rendered where
   * they choose with `PluginComponent` from @termix-ssh/plugin-sdk/ui or
   * `usePluginComponent`. The id should start with a name the plugin owns
   * ("terminal.view"). The props are the owner's contract; document them.
   */
  registerComponent: (
    id: string,
    component: ComponentType<Record<string, unknown>>,
  ) => Disposer;
  registerSshAuthEditor: (editor: SshAuthEditorContribution) => Disposer;
  registerLoginMethod: (method: LoginMethodContribution) => Disposer;
  registerSecondFactorUI: (factor: SecondFactorContribution) => Disposer;
  /**
   * A whole-app layout. Declared in manifest contributes.layouts with the
   * ui:layout capability. Only the chosen layout's plugin is loaded, so
   * register it in activate. Needs plugin API 1.4.
   */
  registerLayout: (layout: LayoutContribution) => Disposer;

  /**
   * Translates a key from the plugin's own locales, for code outside a
   * component (a toast from activate). Components use useTranslation().
   */
  t: TranslateFn;
  /**
   * Whether the current user holds a permission, for code outside a
   * component. A short name resolves to <id>.<name>, as usePermission does.
   * Resolves false before sign-in and when the lookup fails.
   */
  hasPermission: (permission: string) => Promise<boolean>;

  /** HTTP client for this plugin's /plugin-api/<id>/ routes. */
  api: PluginApiClient;
  /**
   * The same client for a resolved connection origin: "remote" reaches the
   * desktop app's connected remote server, anything else is `api`.
   */
  apiFor: (origin?: unknown) => PluginApiClient;
  /**
   * A raw fetch on /plugin-api/<id>/<path> with core's auth, for a response
   * read as a stream (server-sent events), which `api` cannot do.
   */
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** WebSocket URL and auth subprotocols for /plugin-ws/<id>/<path>. */
  wsUrl: (
    path: string,
    options?: { origin?: unknown },
  ) => Promise<PluginWsTarget | null>;
  tabs: TabsApi;
  /**
   * Asks a yes or no question over the main area. For code that runs outside
   * a panel or tab; inside one, useConfirm from @termix-ssh/plugin-sdk/ui asks
   * over that surface instead.
   */
  confirm: (options: ConfirmRequest) => Promise<boolean>;
  /**
   * Asks the person to prove a second factor in a prompt the shell owns, so
   * the plugin never sees the code. True once proved, false when they cancel.
   * In a frame it only works right after the person did something in it.
   * Termix 26.11.2 and plugin API 2.6; check it exists on older cores.
   */
  stepUp?: () => Promise<boolean>;
  /**
   * Asks the person to change a plugin's admin or user settings, another
   * plugin's included. The shell draws its own prompt with each field's value
   * now and the new one (secrets only as set or not set) and, on Apply, saves
   * them with the person's session through the same route and checks as the
   * Plugins settings screen. In a frame it only works right after the person
   * did something in it. Termix 27.1.0; check it exists on older cores and
   * keep a fallback.
   */
  requestSettingsChange?: (
    request: SettingsChangeRequest,
  ) => Promise<SettingsChangeResult>;
  /**
   * What this core's requestSettingsChange takes beyond `values`. Termix
   * 27.1.0; missing on older cores.
   */
  settingsChangeFeatures?: {
    /**
     * True on a core whose requestSettingsChange takes `edits`; an older
     * core refuses a request without `values`.
     */
    listEdits?: boolean;
  };
  /**
   * termix:// links the desktop app was opened with, like
   * termix://connect?host=web-1 from an asset manager. The listener first
   * gets the links that came before it listened. Termix never acts on a link
   * for you except termix://host/<id>, so ask before doing anything a web
   * page could have sent. "command-line" means a --host shortcut on this
   * computer. Desktop app only; Termix 26.11.3.
   */
  deepLinks?: {
    onOpen: (listener: (link: DeepLinkEvent) => void) => () => void;
  };
  /**
   * Opens the diagnostics report page, where the person can download a
   * report to attach to a bug report. Defaults to this plugin, so its log
   * lines and report section come first and the issue goes to its repo;
   * `pluginId: null` makes a report about Termix as a whole. In a frame it
   * only works right after the person clicked. Termix 26.11.3; check it
   * exists on older cores.
   */
  openDiagnostics?: (options?: { pluginId?: string | null }) => void;
  /**
   * Saves a file from one of this plugin's own GET routes, like
   * `/download?path=/var/log/syslog`. The browser downloads it straight from
   * the server, so the save dialog shows at once and a big file never sits
   * in memory. The route should send `Content-Disposition` with the file
   * name; `fileName` is a fallback. Call it from a click. Termix 26.12.0;
   * check it exists on older cores and keep a fallback.
   */
  downloadFromApi?: (
    path: string,
    options?: { fileName?: string },
  ) => Promise<void>;
  /**
   * Web Serial through the shell, for a plugin with device:serial. The
   * browser shows its own port picker and the plugin gets only the port the
   * person picked. Call `request` from a click. Termix 26.11.2 and plugin
   * API 2.8; check it exists on older cores.
   */
  serial?: SerialApi;
  /**
   * WebAuthn steps for a plugin with auth:provide, such as adding a passkey.
   * The shell runs the browser prompt with options from the step this
   * plugin's backend registered (ctx.auth.registerWebAuthnCeremony) and
   * resolves what that step's `finish` returned. Call it from a click.
   * Termix 26.11.2 and plugin API 2.8.
   */
  auth?: {
    webauthn: (
      ceremonyId: string,
      extra?: Record<string, string | number | boolean>,
    ) => Promise<Record<string, unknown>>;
  };
  /**
   * For a login policy plugin (auth:policy): sign the person out, or start
   * the app again once their session changed (a required second factor was
   * set up). A frame can't do either to the window itself. reload answers
   * false when it ran less than ten seconds ago. Termix 26.11.2 and plugin
   * API 2.8.
   */
  session?: {
    signOut: () => Promise<void>;
    reload: () => Promise<boolean>;
  };
  /** The desktop app, when the frontend runs in it. */
  desktop: DesktopApi;
  /** This plugin's docs. Needs plugin API 1.2. */
  docs: DocsApi;
  /**
   * Fires after this plugin's settings are saved from the settings screen or
   * the host editor. Disposed automatically.
   */
  onSettingsChanged: (
    listener: (change: {
      scope: "admin" | "user" | "host";
      hostId?: number;
    }) => void,
  ) => Disposer;
  /** Registered cleanup, run when the plugin is disabled. */
  onDispose: (dispose: Disposer) => void;
}

export type FrontendActivate = (app: TermixApp) => void | Promise<void>;

export interface FrontendModule {
  activate: FrontendActivate;
  deactivate?: () => void | Promise<void>;
}

export function definePluginFrontend(plugin: FrontendModule): FrontendModule {
  return plugin;
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export type TranslateFn = (
  key: string,
  options?: Record<string, unknown> | string,
) => string;

export interface CurrentUser {
  userId: string;
  username: string;
  isAdmin: boolean;
}

export interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
}

export type SettingsScope = "admin" | "user" | "host";

export interface SettingsState {
  values: Record<string, unknown>;
  loaded: boolean;
  save: (values: Record<string, unknown>) => Promise<void>;
}

/** An SSH auth type the server can connect with. */
export interface SshAuthTypeInfo {
  type: string;
  /** Core translation key, or the plugin editor's title. */
  labelKey: string;
  pluginId: string;
  /** Also offered as a stored credential type. */
  credentialType: boolean;
  /** Can connect unattended, for polling. */
  supportsBackground: boolean;
  /** Offered in Quick Connect, for a host that is never saved. */
  quickConnect: boolean;
}

/**
 * What core implements behind the hooks. Internal: a plugin never calls this.
 */
export interface PluginHostBridge {
  usePluginId: () => string;
  useDocsUrl: (
    pluginId: string,
    page?: string,
    anchor?: string,
  ) => string | null;
  useTranslation: (pluginId: string) => {
    t: TranslateFn;
    language: string;
  };
  usePermission: (pluginId: string, permission: string) => boolean;
  useSettings: (
    pluginId: string,
    scope: SettingsScope,
    hostId?: number | string,
  ) => SettingsState;
  useHost: (hostId: string | number | undefined) => PluginHostRecord | null;
  useHosts: () => { hosts: PluginHostRecord[]; loaded: boolean };
  useCurrentUser: () => CurrentUser | null;
  useTheme: () => { theme: "light" | "dark" };
  useShell: () => ShellController | null;
  /** Hosts without it leave scrolling to the view. */
  useShellScroll?: (on: boolean) => void;
  toast: ToastApi;
  getApi: (pluginId: string) => PluginApiClient;
  getApiFor: (pluginId: string, origin: unknown) => PluginApiClient;
  useTabs: () => TabsApi;
  invokeAction: (id: string, ...args: unknown[]) => Promise<unknown>;
  useSshAuthTypes: () => { types: SshAuthTypeInfo[]; loaded: boolean };
  useSlotContributions: (
    slotId: string,
    context?: Record<string, unknown>,
  ) => SlotContribution[];
  usePluginComponent: (
    id: string,
  ) => ComponentType<Record<string, unknown>> | undefined;
  hostProtocols: (host: PluginHostRecord) => string[];
  useHostStatus: (hostId: number | undefined) => HostStatusInfo | null;
  useHostActions: () => HostActionContribution[];
  useCompanions: (tabType: string) => CompanionInfo[];
  useActivityTypes: () => string[];
  activityTarget: (type: string) => ActivityTargetInfo | undefined;
  useExtensions: (pointId: string) => ExtensionContribution[];
  getExtension: (
    pointId: string,
    id: string,
  ) => ExtensionContribution | undefined;
  core: PluginCoreApi;
  usePluginUiPreferences: (pluginId: string) => {
    values: Record<string, unknown>;
    set: (key: string, value: unknown) => void;
  };
}

/** A key combination a user bound in Appearance > Keybindings. */
export interface KeyCombo {
  key: string;
  isCode: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

/**
 * The shell's own actions (nextTab, previousTab, openCommandPalette,
 * reconnectSession) or one a plugin declared in contributes.keybindingActions.
 */
export type KeybindingActionType = string;

/** A bound action: its type plus the parameters its declaration lists. */
export interface KeybindingAction {
  type: KeybindingActionType;
  [param: string]: unknown;
}

export interface CustomKeybinding {
  id: string;
  combo: KeyCombo;
  action: KeybindingAction;
  enabled: boolean;
  overridesDefaultId?: string;
  createdAt: string;
  updatedAt: string;
}

/** Core calls a plugin frontend makes for the signed-in user. */
export interface PluginCoreApi {
  /** Adds a recent-activity entry. `type` is one of the plugin's activityTypes. */
  logActivity: (
    type: string,
    hostId: number,
    hostName: string,
  ) => Promise<void>;
  /** A host's stored password or sudo password, for autofill. Null when unset. */
  getHostPassword: (
    hostId: number,
    field: "password" | "sudoPassword",
  ) => Promise<string | null>;
  /** Updates the saved open-tab record a page reload reattaches from. */
  patchOpenTab: (
    instanceId: string,
    updates: {
      hostId?: number;
      label?: string;
      tabOrder?: number;
      backendSessionId?: string | null;
    },
  ) => Promise<void>;
  /** The user's custom keybindings, enabled or not. */
  getCustomKeybindings: () => Promise<CustomKeybinding[]>;
  /**
   * Runs a bound action through whoever registered it (a plugin's
   * registerKeybindingAction, or the shell for its own). False when nothing
   * running handles that type.
   */
  runKeybindingAction: (
    action: KeybindingAction,
    context?: KeybindingRunContext,
  ) => boolean;
  /** A browser-side UI preference (a cookie, or the desktop app's store). */
  getClientPreference: (name: string) => string | undefined;
  /** Saves a browser-side UI preference where getClientPreference reads it. */
  setClientPreference: (name: string, value: string) => void;
  /**
   * Every host the user can see, fetched now rather than from the shell's
   * cache, carrying only `pluginId`'s host settings.
   */
  listHosts: (pluginId: string) => Promise<PluginHostRecord[]>;
  /** The user's stored credentials, without their secrets. */
  listCredentials: () => Promise<PluginCredentialSummary[]>;
  /** Tells the shell hosts were added or changed, so lists reload. */
  notifyHostsChanged: () => void;
  /** How the user wants host status shown: the brand accent, or green/red. */
  getHostStatusColorScheme: () => "accent" | "status";
  /**
   * The token the desktop app's embedded backend accepts, for work the
   * desktop main process does on the renderer's behalf. Null in a browser.
   */
  getLocalAuthToken: () => string | null;
}

/** A stored credential as a picker needs it. Secrets never leave core. */
export interface PluginCredentialSummary {
  id: number;
  name: string;
  username?: string;
  authType?: string;
}

/** What a recent-activity entry opens and how it is labelled. */
export interface ActivityTargetInfo {
  icon?: IconComponent;
  /** Tab type the entry reopens. */
  tab: string;
  titleKey?: string;
}

/**
 * Core's status for a host, the one behind the host list's dot. online: the
 * port answers. offline: it does not. unknown: not checked yet. "reachable"
 * is no longer sent and stays only so older plugins still type check.
 */
export interface HostStatusInfo {
  status: "online" | "reachable" | "offline" | "unknown";
  /** @deprecated No longer sent. */
  reason?: "host_key_changed";
}

let host: PluginHostBridge | null = null;

/**
 * Called once by core, before any plugin loads. Not part of the plugin API:
 * once set it cannot be swapped, so a plugin cannot replace the bridge every
 * other plugin talks through.
 */
export function __setPluginHost(bridge: PluginHostBridge | null): void {
  if (host && bridge !== host) {
    throw new Error(
      "@termix-ssh/plugin-sdk/frontend: the plugin host is already set",
    );
  }
  host = bridge;
}

/**
 * Set by the shared test setup, so a plugin component rendered on its own in a
 * unit test still has hooks. A global rather than an import, because the test
 * setup and the component can load different copies of this module.
 */
const TEST_HOST_KEY = "__termixTestPluginHost";

function requireHost(): PluginHostBridge {
  const fallback = (globalThis as Record<string, unknown>)[TEST_HOST_KEY] as
    PluginHostBridge | undefined;
  if (!host && fallback) return fallback;
  if (!host) {
    throw new Error(
      "@termix-ssh/plugin-sdk/frontend: no plugin host. Hooks only work inside Termix or renderWithApp().",
    );
  }
  return host;
}

/** The id of the plugin that registered the component being rendered. */
export function usePluginId(): string {
  return requireHost().usePluginId();
}

/**
 * A page of this plugin's docs, or null when the manifest has no docs link.
 * Pass it to PanelShell's docs prop or use DocsLink. Needs plugin API 1.2.
 */
export function useDocsUrl(page?: string, anchor?: string): string | null {
  const bridge = requireHost();
  return bridge.useDocsUrl(bridge.usePluginId(), page, anchor);
}

/**
 * Translation bound to this plugin's namespace. Keys the plugin does not
 * define fall back to core's shared strings (common.*, hosts.*).
 */
export function useTranslation(): { t: TranslateFn; language: string } {
  const bridge = requireHost();
  return bridge.useTranslation(bridge.usePluginId());
}

/**
 * Whether the current user holds a permission. A short name resolves to this
 * plugin's own namespace, a dotted id is taken as given. UI only: the backend
 * route checks again.
 */
export function usePermission(permission: string): boolean {
  const bridge = requireHost();
  return bridge.usePermission(bridge.usePluginId(), permission);
}

export function useSettings(
  scope: SettingsScope,
  hostId?: number | string,
): SettingsState {
  const bridge = requireHost();
  return bridge.useSettings(bridge.usePluginId(), scope, hostId);
}

export function useHost(
  hostId: string | number | undefined,
): PluginHostRecord | null {
  return requireHost().useHost(hostId);
}

export function useHosts(): { hosts: PluginHostRecord[]; loaded: boolean } {
  return requireHost().useHosts();
}

/**
 * Core's status for one host, kept current by the shell's own polling. Null
 * outside the app shell (a standalone window) and for hosts with status
 * checks off.
 */
export function useHostStatus(
  hostId: number | undefined,
): HostStatusInfo | null {
  return requireHost().useHostStatus(hostId);
}

export function useCurrentUser(): CurrentUser | null {
  return requireHost().useCurrentUser();
}

export function useTheme(): { theme: "light" | "dark" } {
  return requireHost().useTheme();
}

/**
 * The live shell, for a layout. Null outside the signed-in app. Needs plugin
 * API 1.4. In a plugin frame (API 2.7) it is read only: tabs, splits, the
 * user and mobile or not; tabs.setActive works right after the person used
 * the frame.
 */
export function useShell(): ShellController | null {
  return requireHost().useShell();
}

/**
 * Lets Termix scroll this tab instead of the view's own scroll box, while
 * `on` is true. The view then lays out at its full height, and parts from
 * other plugins on it move with the page instead of trailing behind it.
 * Turn it off while something needs a fixed height (a full size session, a
 * drag). Only tab views in a frame use it; elsewhere it does nothing. Needs
 * plugin API 2.9.
 */
export function useShellScroll(on: boolean): void {
  requireHost().useShellScroll?.(on);
}

export function useToast(): ToastApi {
  return requireHost().toast;
}

export function logActivity(
  type: string,
  hostId: number,
  hostName: string,
): Promise<void> {
  return requireHost().core.logActivity(type, hostId, hostName);
}

/** Tells the shell hosts were added or changed, so its lists reload. */
export function notifyHostsChanged(): void {
  requireHost().core.notifyHostsChanged();
}

/** How the user wants host status shown: the brand accent, or green/red. */
export function getHostStatusColorScheme(): "accent" | "status" {
  return requireHost().core.getHostStatusColorScheme();
}

/** The desktop app's local backend token, or null in a browser. */
export function getLocalAuthToken(): string | null {
  return requireHost().core.getLocalAuthToken();
}

export function getHostPassword(
  hostId: number,
  field: "password" | "sudoPassword",
): Promise<string | null> {
  return requireHost().core.getHostPassword(hostId, field);
}

export function patchOpenTab(
  instanceId: string,
  updates: Parameters<PluginCoreApi["patchOpenTab"]>[1],
): Promise<void> {
  return requireHost().core.patchOpenTab(instanceId, updates);
}

export function getCustomKeybindings(): Promise<CustomKeybinding[]> {
  return requireHost().core.getCustomKeybindings();
}

export function runKeybindingAction(
  action: KeybindingAction,
  context?: KeybindingRunContext,
): boolean {
  return requireHost().core.runKeybindingAction(action, context);
}

export function getClientPreference(name: string): string | undefined {
  return requireHost().core.getClientPreference(name);
}

export function setClientPreference(name: string, value: string): void {
  requireHost().core.setClientPreference(name, value);
}

export function listCredentials(): Promise<PluginCredentialSummary[]> {
  return requireHost().core.listCredentials();
}

export function usePluginApi(): PluginApiClient {
  const bridge = requireHost();
  return bridge.getApi(bridge.usePluginId());
}

/**
 * This plugin's client for a resolved connection origin: "remote" reaches the
 * desktop app's connected remote server, anything else is usePluginApi's.
 */
export function usePluginApiFor(origin: unknown): PluginApiClient {
  const bridge = requireHost();
  return bridge.getApiFor(bridge.usePluginId(), origin);
}

/**
 * This plugin's Appearance area: the preset it declared in
 * contributes.uiPresets for the user's level, with the user's changes on top.
 * `set` saves one change; null clears it back to the preset.
 */
export function usePluginUiPreferences<
  T extends Record<string, unknown> = Record<string, unknown>,
>(): {
  values: T;
  set: <K extends keyof T & string>(key: K, value: T[K] | null) => void;
} {
  const bridge = requireHost();
  return bridge.usePluginUiPreferences(bridge.usePluginId()) as never;
}

type PanelGridSize = "auto" | "1" | "2" | "3" | "4" | "5" | "6";
const PANEL_GRID_SIZES: readonly string[] = [
  "auto",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
];

/**
 * Grid or list, row density and cards per row for one of this plugin's
 * views, kept in its Appearance area as `<prefix>viewMode`, `<prefix>density`
 * and `<prefix>columns`. Declare those keys in contributes.uiPresets so each
 * preset level can pick a default. Hand columns to ViewToggle and DataView.
 */
export function usePluginPanelView(prefix = ""): {
  view: "grid" | "list";
  density: "comfortable" | "compact";
  compact: boolean;
  columns: PanelGridSize;
  setView: (view: "grid" | "list") => void;
  setDensity: (density: "comfortable" | "compact") => void;
  setColumns: (columns: PanelGridSize) => void;
} {
  const { values, set } = usePluginUiPreferences();
  const view = values[`${prefix}viewMode`] === "list" ? "list" : "grid";
  const density =
    values[`${prefix}density`] === "compact" ? "compact" : "comfortable";
  const saved = values[`${prefix}columns`];
  const columns =
    typeof saved === "string" && PANEL_GRID_SIZES.includes(saved)
      ? (saved as PanelGridSize)
      : "auto";
  return {
    view,
    density,
    compact: density === "compact",
    columns,
    setView: (next) => set(`${prefix}viewMode`, next),
    setDensity: (next) => set(`${prefix}density`, next),
    setColumns: (next) => set(`${prefix}columns`, next),
  };
}

export function useTabs(): TabsApi {
  return requireHost().useTabs();
}

/**
 * The SSH auth types this server can connect with, core's and every enabled
 * plugin's, for pickers such as a default auth type.
 */
export function useSshAuthTypes(): {
  types: SshAuthTypeInfo[];
  loaded: boolean;
} {
  return requireHost().useSshAuthTypes();
}

/**
 * The visible contributions to a slot another plugin owns, with their
 * metadata (id, titleKey, component). For an owner that needs to build a
 * catalog from what was contributed rather than just render it in place, e.g.
 * host-metrics listing manager cards plugins added to "host-metrics.managers"
 * next to its own. Same permission and `when` filtering as ComponentSlot;
 * `context` is what each contribution's `when` sees.
 */
/**
 * The connection protocols a host has switched on: "ssh" plus every protocol
 * a running plugin registered with registerHostProtocol. Lets a
 * plugin offer a protocol without knowing which plugin owns its settings.
 */
export function hostProtocols(record: PluginHostRecord): string[] {
  return requireHost().hostProtocols(record);
}

export function useSlotContributions(
  slotId: string,
  context?: Record<string, unknown>,
): SlotContribution[] {
  return requireHost().useSlotContributions(slotId, context);
}

/**
 * Every host action any running plugin (and core) registered with
 * registerHostAction, for a plugin that offers a picker over "what can I do
 * with this host" without knowing which plugin provides each one - a quick
 * connect widget, say. Reactive: it re-renders as plugins enable and disable.
 */
export function useHostActions(): HostActionContribution[] {
  return requireHost().useHostActions();
}

/**
 * Every panel that can open beside a tab of this type, for a settings screen
 * that lets the user hide or reorder them. Reactive.
 */
export function useCompanions(tabType: string): CompanionInfo[] {
  return requireHost().useCompanions(tabType);
}

/**
 * Recent-activity types every registered tab claims (registerTab's
 * activityTypes), core's and plugins'. For a filter that lists what a user
 * can pick, without knowing which plugin owns each activity type.
 */
export function useActivityTypes(): string[] {
  return requireHost().useActivityTypes();
}

/**
 * What a recent-activity entry of this type opens and how it is labelled -
 * the tab type claiming it through registerTab's activityTypes, core's or a
 * plugin's. undefined for a type nothing claims (its plugin is gone).
 */
export function activityTarget(type: string): ActivityTargetInfo | undefined {
  return requireHost().activityTarget(type);
}

/**
 * Every item any running plugin added to `pointId` with registerExtension.
 * Reactive: it re-renders as plugins enable and disable. In a frame (API
 * 2.7), other plugins' components are placeholders Termix draws over, for a
 * point under your plugin id or listed in manifest `uses`.
 */
export function useExtensions<T extends ExtensionContribution>(
  pointId: string,
): T[] {
  return requireHost().useExtensions(pointId) as T[];
}

/** A single item added to `pointId`, by id, or undefined if none. */
export function getExtension<T extends ExtensionContribution>(
  pointId: string,
  id: string,
): T | undefined {
  return requireHost().getExtension(pointId, id) as T | undefined;
}

/**
 * The component another plugin registered under `id` with
 * app.registerComponent, or undefined while that plugin is off. In a frame
 * (API 2.7) it is a placeholder Termix draws over; list the id in manifest
 * `uses`.
 */
export function usePluginComponent(
  id: string,
): ComponentType<Record<string, unknown>> | undefined {
  return requireHost().usePluginComponent(id);
}

/**
 * Runs an action another plugin registered, from anywhere in a plugin's code.
 * Resolves undefined when nobody registered it, so an optional dependency
 * that is switched off reads as "nothing there".
 */
export function invokeAction(id: string, ...args: unknown[]): Promise<unknown> {
  return requireHost().invokeAction(id, ...args);
}

// ---------------------------------------------------------------------------
// Connection retry
// ---------------------------------------------------------------------------

export type ConnectionRetryStatus =
  "connecting" | "connected" | "error" | "disconnected";

export interface UseConnectionRetryOptions {
  connect: () => void | Promise<void>;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  enabled?: boolean;
  autoStart?: boolean;
}

export interface UseConnectionRetryResult {
  status: ConnectionRetryStatus;
  attempt: number;
  maxAttempts: number;
  nextRetryInMs: number | null;
  markConnected: () => void;
  markFailed: () => void;
  retryNow: () => void;
  reset: () => void;
}

const COUNTDOWN_TICK_MS = 250;
const RETRY_JITTER_RATIO = 0.1;

export function computeReconnectDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random = Math.random,
): number {
  const base = Math.min(
    baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)),
    maxDelayMs,
  );
  const jitter = base * RETRY_JITTER_RATIO * (random() * 2 - 1);
  return Math.max(baseDelayMs, Math.min(maxDelayMs, Math.round(base + jitter)));
}

/**
 * Exponential-backoff reconnect with jitter, for a plugin's own connect flow
 * (docker's console, host-metrics polling, remote desktop tokens, the file
 * manager). Promoted here once a fourth plugin needed its own copy of the
 * same hook.
 */
export function useConnectionRetry({
  connect,
  maxAttempts = 8,
  baseDelayMs = 2000,
  maxDelayMs = 8000,
  enabled = true,
  autoStart = true,
}: UseConnectionRetryOptions): UseConnectionRetryResult {
  const [status, setStatus] = useState<ConnectionRetryStatus>("connecting");
  const [attempt, setAttempt] = useState(0);
  const [nextRetryInMs, setNextRetryInMs] = useState<number | null>(null);

  const connectRef = useRef(connect);
  connectRef.current = connect;

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const attemptRef = useRef(0);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const isMountedRef = useRef(true);
  const markFailedRef = useRef<() => void>(() => {});

  const clearTimers = useCallback(() => {
    if (retryTimeoutRef.current) {
      clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = null;
    }
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
  }, []);

  const runConnect = useCallback(() => {
    if (!isMountedRef.current) return;
    setStatus("connecting");
    try {
      void Promise.resolve(connectRef.current()).catch(() => {
        markFailedRef.current();
      });
    } catch {
      markFailedRef.current();
    }
  }, []);

  const scheduleRetry = useCallback(() => {
    if (attemptRef.current >= maxAttempts) {
      setStatus("disconnected");
      setNextRetryInMs(null);
      return;
    }

    attemptRef.current += 1;
    setAttempt(attemptRef.current);

    const delay = computeReconnectDelay(
      attemptRef.current,
      baseDelayMs,
      maxDelayMs,
    );

    let remaining = delay;
    setNextRetryInMs(remaining);
    countdownIntervalRef.current = setInterval(() => {
      remaining = Math.max(0, remaining - COUNTDOWN_TICK_MS);
      setNextRetryInMs(remaining);
    }, COUNTDOWN_TICK_MS);

    retryTimeoutRef.current = setTimeout(() => {
      clearTimers();
      if (!isMountedRef.current || !enabledRef.current) return;
      runConnect();
    }, delay);
  }, [baseDelayMs, maxDelayMs, maxAttempts, clearTimers, runConnect]);

  const markConnected = useCallback(() => {
    clearTimers();
    attemptRef.current = 0;
    setAttempt(0);
    setNextRetryInMs(null);
    if (isMountedRef.current) setStatus("connected");
  }, [clearTimers]);

  const markFailed = useCallback(() => {
    clearTimers();
    if (!isMountedRef.current) return;
    setStatus("error");
    if (enabledRef.current) {
      scheduleRetry();
    } else {
      setNextRetryInMs(null);
    }
  }, [clearTimers, scheduleRetry]);
  markFailedRef.current = markFailed;

  const retryNow = useCallback(() => {
    clearTimers();
    attemptRef.current = 0;
    setAttempt(0);
    setNextRetryInMs(null);
    runConnect();
  }, [clearTimers, runConnect]);

  const reset = useCallback(() => {
    clearTimers();
    attemptRef.current = 0;
    setAttempt(0);
    setNextRetryInMs(null);
    if (isMountedRef.current) setStatus("connecting");
  }, [clearTimers]);

  useEffect(() => {
    isMountedRef.current = true;
    if (autoStart) {
      runConnect();
    }
    return () => {
      isMountedRef.current = false;
      clearTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on unmount only, clearTimers reads refs
  }, []);

  useEffect(() => {
    if (enabled && status === "error" && !retryTimeoutRef.current) {
      scheduleRetry();
    }
    if (!enabled) {
      clearTimers();
      setNextRetryInMs(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only turning retry on or off restarts it
  }, [enabled]);

  return {
    status,
    attempt,
    maxAttempts,
    nextRetryInMs,
    markConnected,
    markFailed,
    retryNow,
    reset,
  };
}

export type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
export type { ReactNode };

// The desktop bridge types, and the window.electronAPI global they declare.
export type * from "@termix-ssh/plugin-sdk/desktop";
