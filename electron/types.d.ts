// Shared types of the desktop main process. Checked by tsconfig.electron.json,
// never shipped.
import type * as Electron from "electron";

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
}

export interface WindowPlace {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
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
export type LinkQueue = ReturnType<
  typeof import("./deep-link.cjs").createLinkQueue
>;
export type IpcGuard = ReturnType<
  typeof import("./ipc-guard.cjs").createIpcGuard
>;
export type TempFiles = ReturnType<
  typeof import("./temp-files.cjs").createTempFileManager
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
export type AppUpdater = ReturnType<
  typeof import("./auto-updater.cjs").createUpdater
>;
