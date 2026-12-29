// Shared types of the desktop main process. Checked by tsconfig.electron.json,
// never shipped.
import type * as Electron from "electron";
import type {
  DesktopAction,
  DesktopConnectItem,
  DesktopConnectRequest,
  DesktopHostShortcut,
  DesktopLockLook,
  DesktopSystemChanges,
  DesktopSystemFeatures,
  DesktopSystemTexts,
} from "../src/types/desktop-bridge.js";

/** The parts of Electron a module gets handed, so a test can stand in. */
export type ElectronModule = typeof Electron;

export type Log = (...args: unknown[]) => void;

/** What the parts of the main process share. */
export interface AppState {
  mainWindow: Electron.BrowserWindow | null;
  /** Windows holding a tab that was moved out of the main one. */
  popouts: Set<Electron.BrowserWindow>;
  tray: Electron.Tray | null;
  isQuitting: boolean;
  /**
   * Startup opens the main window once the page is served. A window asked for
   * before that (Dock icon, Window menu) would load nothing and stay blank.
   */
  canOpenWindow: boolean;
  /**
   * Hidden windows open and close while saved settings move over, which must
   * not count as the user closing the app.
   */
  movingStorage: boolean;
  backendPort: number;
  /** Set when the app starts; every way to a window goes through it. */
  appLock: AppLock | null;
}

export interface WindowPlace {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  fullScreen: boolean;
}

export type UpdateMode = "automatic" | "prompt" | "never";
export type MacTrayIcon = "monochrome" | "color" | "hidden";

/** desktop-settings.json, with the defaults filled in. */
export interface DesktopSettings {
  defaultConnectionOrigin: "local" | "remote";
  updateMode: UpdateMode;
  macTrayIcon: MacTrayIcon;
  closeToTray: boolean;
  trayNoticeShown: boolean;
  hardwareAcceleration: boolean;
  keepWebLogins: boolean;
  /** Links of these kinds open in Termix. */
  openSshLinks: boolean;
  openRdpLinks: boolean;
  openVncLinks: boolean;
  /** Alerts show as system notifications while the app is in the back. */
  systemNotifications: boolean;
  /** Recent and pinned hosts in the jump list or Dock menu. */
  hostShortcuts: boolean;
  /** The global shortcut for a terminal, "" for off. */
  quickTerminalKeys: string;
  /** A start at login goes to the tray. */
  startInTray: boolean;
  windowPlace?: WindowPlace;
}

export type DesktopSettingsStore = typeof import("./desktop-settings.cjs");

/** Why the embedded backend died, for the page's failure screen. */
export interface BackendFailure {
  reason: string;
  port: number | null;
  lines?: string[];
}

export interface DeepLink {
  url: string;
  source: "os-scheme" | "command-line";
}

export type ConnectRequest = DesktopConnectRequest;
export type LinkScheme = DesktopConnectRequest["protocol"];

/** What waits for the page: a link, something about to ask, or an action. */
export type LinkItem = DeepLink | DesktopConnectItem | DesktopAction;

export interface LinkOptions {
  /** Whether links of this kind are turned on. */
  opens?: (scheme: LinkScheme) => boolean;
}

export type HostShortcut = DesktopHostShortcut;
export type SystemTexts = DesktopSystemTexts;
export type SystemChanges = DesktopSystemChanges;
export type SystemFeatureState = DesktopSystemFeatures;

/** An alert the backend wants shown by the system. */
export interface AlertNotice {
  origin: "local" | "linked";
  title: string;
  body: string;
  severity: string;
  /** A host on this computer. */
  hostId: number | null;
}

export type SystemFeatures = ReturnType<
  typeof import("./system-features.cjs").createSystemFeatures
>;

export interface PinHash {
  salt: string;
  hash: string;
}

/** The key Windows Hello signs with, made in the lock window. */
export interface HelloKey {
  id: string;
  publicKey: string;
}

/** What the app lock keeps, see app-lock-store.cjs. */
export interface AppLockRecord {
  pin: PinHash;
  /** Minutes without input, 0 for never. */
  delay: number;
  /** Lock when the computer sleeps or its screen locks. */
  onSleep: boolean;
  /** Touch ID or Windows Hello next to the PIN. */
  biometrics: boolean;
  helloKey: HelloKey | null;
  fails: number;
  waitUntil: number;
  look: AppLockLook | null;
}

export interface PinResult {
  ok: boolean;
  reason?: "wrong" | "wait" | "busy" | "broken" | "bad";
  waitMs?: number;
  createHello?: { challenge: string };
}

export type AppLockTexts = DesktopLockLook["texts"];
export type AppLockColors = DesktopLockLook["colors"];
export type AppLockLook = DesktopLockLook;

export interface LockPageState {
  look: AppLockLook;
  broken: boolean;
  waitMs: number;
  touchId: boolean;
  hello: boolean;
}

/** What electron/lock-page/preload.js gives the lock window's page. */
export interface LockPageBridge {
  state: () => Promise<LockPageState>;
  pin: (pin: string) => Promise<PinResult>;
  touchId: () => Promise<boolean>;
  helloAsk: () => Promise<{ id: string; challenge: string } | null>;
  helloUnlock: (answer: object) => Promise<boolean>;
  helloCreated: (answer: object | null) => Promise<void>;
  startOver: () => Promise<boolean>;
}

export interface TrayNoticeText {
  title: string;
  body: string;
}

/** A remembered login cookie of one server. */
export interface LoginCookie {
  name: string;
  value: string;
  origin: string;
  path: string;
  expiresAt: number | null;
}

/** An answer to the embedded backend or the page. */
export interface ActionResult {
  success: boolean;
  error?: string;
}

/** What clearing the kept web page logins managed to do. */
export interface ClearResult {
  cleared: boolean;
  saved: boolean;
}

/** A backend process, wrapped to look like a forked child. */
export type BackendChild = ReturnType<
  typeof import("./backend-process.cjs").wrapUtilityProcess
>;

export type EmbeddedViews = ReturnType<
  typeof import("./embedded-view.cjs").createEmbeddedViews
>;
export type IsolatedWindows = ReturnType<
  typeof import("./isolated-window.cjs").createIsolatedWindows
>;
export type KeptWebLogins = ReturnType<
  typeof import("./kept-web-logins.cjs").createKeptWebLogins
>;
export type LinkSchemes = ReturnType<
  typeof import("./link-schemes.cjs").createLinkSchemes
>;
export type LinkQueue = ReturnType<
  typeof import("./deep-link.cjs").createLinkQueue
>;
export type IpcGuard = ReturnType<
  typeof import("./ipc-guard.cjs").createIpcGuard
>;
export type TempFiles = ReturnType<
  typeof import("./temp-files.cjs").createTempFileManager
>;
export type SecretClipboard = ReturnType<
  typeof import("./secret-clipboard.cjs").createSecretClipboard
>;
export type LoginCookies = ReturnType<
  typeof import("./login-cookies.cjs").createLoginCookies
>;
export type BackendService = ReturnType<
  typeof import("./local-services.cjs").createBackendService
>;
export type SettingsFile = ReturnType<
  typeof import("./settings-file.cjs").createSettingsFile
>;
export type LocalShells = ReturnType<
  typeof import("./local-shells.cjs").createLocalShells
>;
export type AppTray = ReturnType<typeof import("./app-tray.cjs").createAppTray>;
export type AppLock = ReturnType<typeof import("./app-lock.cjs").createAppLock>;
export type AppUpdater = ReturnType<
  typeof import("./auto-updater.cjs").createUpdater
>;
