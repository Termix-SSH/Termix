/**
 * window.electronAPI: what the desktop app's preload script
 * (electron/preload.js) gives the page. The preload is checked against this
 * type and the UI reads it through desktopBridge() in src/ui/lib, so the two
 * can't drift apart.
 */
import type { RdpSound } from "./rdp-sound.js";

interface DesktopDeepLink {
  url: string;
  source: "os-scheme" | "command-line";
}

type DesktopLinkItem = DesktopDeepLink | DesktopConnectItem | DesktopAction;

interface DesktopViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A page comes as a url (the shell's own) or a grant a plugin's backend made. */
interface DesktopViewOptions {
  id: string;
  url?: string;
  grant?: string;
  pluginId?: string;
  bounds: DesktopViewBounds;
  visible: boolean;
}

interface DesktopDialogOptions {
  title?: string;
  buttonLabel?: string;
  message?: string;
  nameFieldLabel?: string;
  defaultPath?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
  properties?: string[];
}

interface DesktopActionResult {
  success: boolean;
  error?: string;
}

interface DesktopTempResult extends DesktopActionResult {
  tempId?: string;
  path?: string;
}

interface DesktopTempFile {
  content: string;
  encoding?: "base64" | "utf8";
}

export type DesktopUpdateMode = "automatic" | "prompt" | "never";

type DesktopInstallKind = "auto" | "manual" | "store" | "disabled";

type DesktopUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "up-to-date"
  | "error";

export interface DesktopUpdateState {
  kind: DesktopInstallKind;
  mode: DesktopUpdateMode;
  currentVersion: string;
  status: DesktopUpdateStatus;
  version: string | null;
  releaseUrl: string | null;
  progress: number | null;
  /** Bytes so far, the file size and the speed. */
  transferred: number | null;
  total: number | null;
  bytesPerSecond: number | null;
  error: string | null;
}

export interface DesktopUpdatesBridge {
  getState: () => Promise<DesktopUpdateState | null>;
  check: () => Promise<DesktopUpdateState | null>;
  download: () => Promise<DesktopUpdateState | null>;
  install: () => Promise<boolean>;
  setMode: (mode: DesktopUpdateMode) => Promise<DesktopUpdateState | null>;
  onState: (callback: (state: DesktopUpdateState) => void) => () => void;
}

/** What the page may read and change of the desktop app's own settings. */
export interface DesktopPageSettings {
  defaultConnectionOrigin: "local" | "remote";
  closeToTray: boolean;
  hardwareAcceleration: boolean;
  keepWebLogins: boolean;
  /** False when the system has no protected storage to keep logins in. */
  keepWebLoginsAvailable: boolean;
  openSshLinks: boolean;
  openRdpLinks: boolean;
  openVncLinks: boolean;
}

/**
 * An ssh, rdp or vnc link or a .rdp file someone opened with Termix, as main
 * read it. Nothing in it can be trusted, so the page shows it and asks.
 */
export interface DesktopConnectRequest {
  protocol: "ssh" | "rdp" | "vnc";
  from: "link" | "file";
  fileName?: string;
  host: string;
  port?: number;
  username?: string;
  domain?: string;
  /** There was a password, which was thrown away. */
  hadPassword?: boolean;
  gatewayHost?: string;
  gatewayPort?: number;
  /** A RemoteApp program and its arguments. */
  program?: string;
  programArgs?: string;
  /** Runs instead of the desktop. */
  shell?: string;
  loadBalance?: string;
  /** Where an RDP file or link wants the sound. */
  sound?: RdpSound;
  /** What a .rdp file wants to share with the server. */
  wants?: { clipboard: boolean; drives: boolean; printers: boolean };
}

export type DesktopConnectItem =
  | { connect: DesktopConnectRequest }
  /** Could not be read, or had something in it Termix does not take. */
  | { refused: "link" | "file" }
  /** Links of this kind are turned off. */
  | { off: DesktopConnectRequest["protocol"] };

/**
 * Something the system asked the app to do, handed to the page: a clicked
 * alert notification, or the global shortcut. Only the main process makes
 * these, never a link.
 */
export type DesktopAction =
  | { action: "terminal" }
  | { action: "alerts" }
  | {
      action: "alert";
      /** An alert of the linked server, which this app's inbox doesn't hold. */
      title: string;
      body: string;
      severity: string;
      /** The host on this computer, when the alert names one. */
      hostId: number | null;
    };

/** A host offered in the jump list or the Dock menu. */
export interface DesktopHostShortcut {
  id: number;
  name: string;
  pinned: boolean;
}

/** The words the main process shows, in the person's language. */
interface DesktopSystemTexts {
  lockedAlertTitle: string;
  lockedAlertBody: string;
  pinnedHosts: string;
  recentHosts: string;
}

/** The system features of the desktop app and what they really do here. */
export interface DesktopSystemFeatures {
  notifications: { supported: boolean; on: boolean };
  startAtLogin: {
    supported: boolean;
    /** What the system says, not what was asked. */
    on: boolean;
    inTray: boolean;
    /** Set when the system turned it off or waits for the person. */
    blocked: "system" | "approval" | null;
  };
  /** Null where the system has no jump list or Dock menu. */
  hostShortcuts: { kind: "jumpList" | "dock"; on: boolean } | null;
  quickTerminal: {
    keys: string;
    /** "taken": another app holds the keys, or the system refused them. */
    state: "off" | "on" | "taken";
  };
}

export interface DesktopSystemChanges {
  notifications?: boolean;
  startAtLogin?: boolean;
  startInTray?: boolean;
  hostShortcuts?: boolean;
  /** An Electron accelerator, "" for off. */
  quickTerminalKeys?: string;
}

/** What saving desktop settings answers. */
interface DesktopSettingsResult extends DesktopActionResult {
  /** Termix can't become the app for these links itself on this system. */
  pickInSystem?: boolean;
}

/** The desktop app's own backend. */
interface EmbeddedServerStatus {
  running: boolean;
  /** Null when the dev runner owns the backend. */
  pluginsListed: boolean | null;
  /** Set once the backend is gone for good, null while it runs or starts. */
  failure: { reason: string; port: number | null; lines?: string[] } | null;
  dataDir: string | null;
}

export interface ExternalLoginResult {
  success: boolean;
  token?: string | null;
  error?: string;
  /** The login stopped for a second factor. */
  secondFactor?: boolean;
  tempToken?: string | null;
  factors?: string | null;
}

export interface ProxySignInResult {
  /** The proxy's cookies as one Cookie header value. */
  cookie?: string;
  cancelled?: boolean;
  error?: string;
}

/** An added shell's id, or why nothing was added. */
export interface DesktopShellAdded {
  id?: string;
  reason?: "cancelled" | "folder" | "limit";
}

/** The words and colors of the lock window, which has no page of ours in it. */
export interface DesktopLockLook {
  /** The picked language, for the window's html lang. */
  lang?: string;
  texts: {
    title: string;
    intro: string;
    pin: string;
    unlock: string;
    wrong: string;
    /** Holds {time}, filled in as it counts down. */
    wait: string;
    touchId: string;
    /** macOS shows it after "Termix is trying to". */
    touchIdReason: string;
    touchIdFailed: string;
    hello: string;
    helloFailed: string;
    forgot: string;
    startOverTitle: string;
    startOverText: string;
    startOver: string;
    startOverFailed: string;
    cancel: string;
    broken: string;
  };
  colors: {
    background: string;
    field: string;
    text: string;
    muted: string;
    line: string;
    button: string;
    primary: string;
    primaryText: string;
    focus: string;
    danger: string;
  };
}

export interface DesktopLockSettings {
  on: boolean;
  /** Minutes without input before it locks, 0 for never. */
  delay: number;
  /** Lock when the computer sleeps or its screen locks. */
  onSleep: boolean;
  /** Touch ID or Windows Hello next to the PIN. */
  biometrics: boolean;
  /** Whether this Mac has Touch ID set up. */
  touchId: boolean;
}

export interface DesktopPinResult {
  ok: boolean;
  reason?: "wrong" | "wait" | "busy" | "broken" | "bad";
  waitMs?: number;
}

export interface DesktopBridge {
  isElectron: true;
  isDev: boolean;
  /** The port of the app's own backend, 30001 unless it was taken. */
  backendPort: number | undefined;
  getAppVersion: () => Promise<string>;
  getPlatform: () => Promise<string>;
  /** Whether a screen reader or other assistive tool is running. */
  isScreenReaderActive: () => Promise<boolean>;
  /** Kept so the interface size can reset a zoom an earlier build applied. */
  setZoomFactor: (factor: number) => void;

  /** The callback gets every new link, the promise the ones before it. */
  onDeepLink: (
    callback: (link: DesktopLinkItem) => void,
  ) => Promise<DesktopLinkItem[]>;

  /** Notifications, start at login, host shortcuts and the global shortcut. */
  system: {
    get: () => Promise<DesktopSystemFeatures>;
    set: (changes: DesktopSystemChanges) => Promise<DesktopSystemFeatures>;
    setHosts: (hosts: DesktopHostShortcut[]) => void;
    setTexts: (texts: DesktopSystemTexts) => void;
  };

  /** Whether the app-drawn title bar shows (full screen hides it). */
  getTitleBarVisible: () => Promise<boolean>;
  onTitleBarVisibleChange: (callback: (visible: boolean) => void) => () => void;
  /** Keeps the window controls the system draws in the colors of the theme. */
  setTitleBarOverlay: (colors: {
    color?: string;
    symbolColor?: string;
  }) => Promise<void>;
  /** Text for the notice the first time closing the window hides the app. */
  setTrayNoticeText: (text: { title: string; body: string }) => void;

  getEmbeddedServerStatus: () => Promise<EmbeddedServerStatus>;
  /** Last lines of the app's own log. */
  getDesktopLog: () => Promise<string[]>;
  openLogFolder: () => Promise<DesktopActionResult>;
  /** Quits the whole app and starts it again. */
  restartApp: () => Promise<void>;
  /** Missing in App Store builds, which the store updates. */
  updates: DesktopUpdatesBridge | undefined;

  getSetting: (key: string) => Promise<unknown>;
  setSetting: (key: string, value: unknown) => Promise<DesktopActionResult>;

  clearSessionCookies: () => Promise<void>;
  /** Signs in with the system browser, which answers on a local port. */
  externalBrowserLogin: (
    authUrl: string,
    callbackPort: number,
    /** Comes back with the answer, so no other answer counts. */
    callbackState?: string,
  ) => Promise<ExternalLoginResult>;
  /** Signs in to a login proxy in front of a server. */
  /** The server the sign in panel shows, so its frame headers are dropped. */
  setSignInServer: (serverUrl: string | null) => Promise<void>;
  proxySignIn: (
    serverUrl: string,
    title?: string,
  ) => Promise<ProxySignInResult>;

  showSaveDialog: (
    options: DesktopDialogOptions,
  ) => Promise<{ canceled: boolean; filePath: string }>;
  showOpenDialog: (
    options: DesktopDialogOptions,
  ) => Promise<{ canceled: boolean; filePaths: string[] }>;
  /** Saves a plugin's download. False when the address is not one. */
  downloadUrl: (url: string) => Promise<boolean>;

  createTempFile: (
    file: DesktopTempFile & { fileName: string },
  ) => Promise<DesktopTempResult>;
  createTempFolder: (folder: {
    folderName: string;
    files: Array<DesktopTempFile & { relativePath: string }>;
  }) => Promise<DesktopTempResult>;
  cleanupTempFile: (tempId: string) => Promise<DesktopActionResult>;
  /** Puts what is in a temp folder on this computer's clipboard, as files. */
  copyTempFiles: (tempId: string) => Promise<DesktopActionResult>;
  startDragToDesktop: (drag: {
    tempId: string;
    fileName?: string;
  }) => Promise<DesktopActionResult>;
  /** Starts a native drag. Call it synchronously in dragstart. */
  startDragFiles: (tempIds: string[]) => void;

  /**
   * Shells of the local terminal that the user added. The program is picked
   * and confirmed in the app's own dialogs, never named by the page.
   */
  localShells: {
    add: (shell: {
      name: string;
      args: string;
      cwd: string;
    }) => Promise<DesktopShellAdded>;
    remove: (id: string) => Promise<void>;
  };

  /** Native web views placed over an element of the page. */
  embeddedView: {
    open: (options: DesktopViewOptions) => Promise<DesktopActionResult>;
    setBounds: (id: string, bounds: DesktopViewBounds) => Promise<void>;
    setVisible: (id: string, visible: boolean) => Promise<void>;
    close: (id: string) => Promise<void>;
    navigate: (id: string, action: "reload" | "back") => Promise<void>;
    signIn: (id: string, username: string, password: string) => Promise<void>;
    /** A page asked for a login with HTTP auth. */
    onLogin: (callback: (id: string) => void) => () => void;
  };

  /** The app lock. The page sets it up and can lock, but never unlock. */
  appLock: {
    get: () => Promise<DesktopLockSettings>;
    lock: () => Promise<boolean>;
    /** Called each time it locks. Older apps don't have it. */
    onLocked?: (callback: () => void) => () => void;
    /** Turns it on, or changes the PIN when `current` is right. */
    setPin: (next: string, current?: string) => Promise<DesktopPinResult>;
    turnOff: (pin: string) => Promise<DesktopPinResult>;
    choose: (
      choices: Partial<
        Pick<DesktopLockSettings, "delay" | "onSleep" | "biometrics">
      >,
    ) => Promise<DesktopLockSettings>;
    setLook: (look: DesktopLockLook) => void;
  };

  removeAllListeners: (channel: string) => void;
  invoke: {
    (channel: "get-desktop-settings"): Promise<DesktopPageSettings>;
    (
      channel: "save-desktop-settings",
      settings: Partial<DesktopPageSettings>,
    ): Promise<DesktopSettingsResult>;
    (channel: "get-previous-server-url"): Promise<{ serverUrl: string | null }>;
  };
}

export interface DesktopClipboard {
  writeText: (text: string) => Promise<boolean>;
  /** Kept out of clipboard history, and cleared after a while unless 0. */
  writeSecret?: (text: string, seconds: number) => Promise<boolean>;
  readText: () => Promise<string>;
}
