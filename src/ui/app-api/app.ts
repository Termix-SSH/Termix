import type { Disposer, PluginHostRecord } from "./hosts.js";
import type {
  RailItemContribution,
  PanelProps,
  PanelOptions,
  TabProps,
  TabOptions,
  HostEditorSectionContribution,
  HostActionContribution,
} from "./contributions.js";
import type {
  CompanionProps,
  CompanionOptions,
  CompanionLayout,
  DashboardCardContribution,
  ExtensionContribution,
  SettingsComponentProps,
  ActionHandler,
  ActionSlotDefinition,
  SlotContribution,
} from "./views.js";
import type {
  PluginTabRecord,
  LayoutContribution,
  TabsApi,
  ConfirmRequest,
  DeepLinkEvent,
  SettingsChangeRequest,
  SettingsChangeResult,
} from "./shell.js";
import type { HostProtocolContribution } from "./protocols.js";
import type {
  HostBadgeContribution,
  HostStatusIndicatorContribution,
  HostEditorToolbarItemContribution,
  HostContextMenuItemContribution,
  HostIconContribution,
  HostSectionContribution,
  HostTreeChildrenContribution,
} from "./host-data.js";
import type {
  PaletteEntryContribution,
  PaletteGroupContribution,
  KeybindingActionContribution,
  KeybindingDefaultContribution,
} from "./palette-and-keys.js";
import type {
  OnboardingStepContribution,
  SshAuthEditorContribution,
  LoginMethodContribution,
  SecondFactorContribution,
  SerialApi,
} from "./sign-in.js";
import type { ComponentType } from "react";
import type { PluginManifest } from "../../backend/plugins/sdk/manifest.js";

export type TranslateFn = (
  key: string,
  options?: Record<string, unknown> | string,
) => string;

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

interface PluginWsTarget {
  url: string;
  protocols?: string[];
}

/** Where the frontend runs, for a plugin that behaves differently in the desktop app. */
interface DesktopApi {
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
interface DocsApi {
  /** The docs link, or null when the manifest has none. */
  readonly url: string | null;
  /** A page of the docs ("setup"), with an optional anchor. */
  page: (page?: string, anchor?: string) => string | null;
  /** Opens a page in a new tab. Does nothing without a docs link. */
  open: (page?: string, anchor?: string) => void;
}

interface TermixAppInfo {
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
interface FrameInfo {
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

type FrontendActivate = (app: TermixApp) => void | Promise<void>;

export interface FrontendModule {
  activate: FrontendActivate;
  deactivate?: () => void | Promise<void>;
}
