const { contextBridge, ipcRenderer, webFrame } = require("electron");

const ALLOWED_INVOKE_CHANNELS = new Set([
  "get-desktop-settings",
  "get-previous-server-url",
  "save-desktop-settings",
]);

/**
 * @param {string} channel
 * @param {unknown[]} args
 */
function invokeAllowed(channel, ...args) {
  if (!ALLOWED_INVOKE_CHANNELS.has(channel)) {
    return Promise.reject(new Error(`IPC channel is not allowed: ${channel}`));
  }
  return ipcRenderer.invoke(channel, ...args);
}

// The embedded backend's port, picked by the main process at startup.
const backendPortArg = process.argv.find((arg) =>
  arg.startsWith("--termix-backend-port="),
);
const backendPort = backendPortArg
  ? Number(backendPortArg.split("=")[1])
  : undefined;

/**
 * Calls back for every message on a channel. Returns a function that stops it.
 * @param {string} channel
 * @param {(value: any) => void} callback
 */
function listen(channel, callback) {
  /**
   * @param {unknown} _event
   * @param {unknown} value
   */
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

/** @type {import("../src/types/desktop-bridge.js").DesktopBridge} */
const electronAPI = {
  backendPort,
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  // Kept so the interface size can reset a zoom an earlier build applied.
  setZoomFactor: (factor) => {
    const value = Number(factor);
    if (!Number.isFinite(value)) return;
    webFrame.setZoomFactor(Math.min(2, Math.max(0.5, value)));
  },
  getPlatform: () => ipcRenderer.invoke("get-platform"),
  isScreenReaderActive: () => ipcRenderer.invoke("screen-reader-active"),

  // termix:// links and --host shortcuts. The callback gets every new one,
  // and the returned promise the ones that came before it listened.
  onDeepLink: (callback) => {
    listen("deep-link", callback);
    return ipcRenderer.invoke("deep-link:take");
  },

  // Notifications, start at login, the jump list or Dock menu and the global
  // shortcut.
  system: {
    get: () => ipcRenderer.invoke("system-features:get"),
    set: (changes) => ipcRenderer.invoke("system-features:set", changes),
    setHosts: (hosts) => ipcRenderer.send("system-features:hosts", hosts),
    setTexts: (texts) => ipcRenderer.send("system-features:texts", texts),
  },

  // Whether the app-drawn title bar shows in this window, and when it changes
  // (full screen hides it).
  getTitleBarVisible: () => ipcRenderer.invoke("get-title-bar-visible"),
  onTitleBarVisibleChange: (callback) =>
    listen("title-bar-visible-changed", callback),
  // Keeps the window controls the system draws in the colors of the theme.
  setTitleBarOverlay: (colors) =>
    ipcRenderer.invoke("set-title-bar-overlay", colors),
  getEmbeddedServerStatus: () =>
    ipcRenderer.invoke("get-embedded-server-status"),
  // Last lines of the app's own log, for the diagnostics report.
  getDesktopLog: () => ipcRenderer.invoke("diagnostics-desktop-log"),
  openLogFolder: () => ipcRenderer.invoke("open-log-folder"),
  restartApp: () => ipcRenderer.invoke("restart-app"),

  // App Store builds are updated by the store.
  updates: process.mas
    ? undefined
    : {
        getState: () => ipcRenderer.invoke("desktop-update-get-state"),
        check: () => ipcRenderer.invoke("desktop-update-check"),
        download: () => ipcRenderer.invoke("desktop-update-download"),
        install: () => ipcRenderer.invoke("desktop-update-install"),
        setMode: (mode) => ipcRenderer.invoke("desktop-update-set-mode", mode),
        onState: (callback) => listen("desktop-update-state", callback),
      },

  // The app lock: its settings, and locking by hand. Nothing here opens it.
  appLock: {
    get: () => ipcRenderer.invoke("app-lock:get"),
    lock: () => ipcRenderer.invoke("app-lock:lock"),
    onLocked: (callback) => listen("app-lock:locked", () => callback()),
    setPin: (next, current) =>
      ipcRenderer.invoke("app-lock:set-pin", next, current),
    turnOff: (pin) => ipcRenderer.invoke("app-lock:turn-off", pin),
    choose: (choices) => ipcRenderer.invoke("app-lock:choose", choices),
    setLook: (look) => ipcRenderer.send("app-lock:look", look),
  },

  removeAllListeners: (channel) => {
    ipcRenderer.removeAllListeners(channel);
  },
  isElectron: true,
  isDev: process.env.NODE_ENV === "development",

  getSetting: (key) => ipcRenderer.invoke("get-setting", key),
  setSetting: (key, value) => ipcRenderer.invoke("set-setting", key, value),

  clearSessionCookies: () => ipcRenderer.invoke("clear-session-cookies"),

  // Translated text for the notice shown the first time closing the window
  // leaves the app running in the tray.
  setTrayNoticeText: (text) => ipcRenderer.send("set-tray-notice-text", text),

  externalBrowserLogin: (authUrl, callbackPort, callbackState) =>
    ipcRenderer.invoke(
      "external-browser-login",
      authUrl,
      callbackPort,
      callbackState,
    ),

  // The server the sign in panel is about to show, null when it closes.
  setSignInServer: (serverUrl) =>
    ipcRenderer.invoke("set-sign-in-server", serverUrl),

  // Sign in to a login proxy in front of a server; resolves { cookie }.
  proxySignIn: (serverUrl, title) =>
    ipcRenderer.invoke("proxy-sign-in", serverUrl, title),

  showSaveDialog: (options) => ipcRenderer.invoke("show-save-dialog", options),
  downloadUrl: (url) => ipcRenderer.invoke("download-url", url),
  showOpenDialog: (options) => ipcRenderer.invoke("show-open-dialog", options),
  createTempFile: (fileData) =>
    ipcRenderer.invoke("create-temp-file", fileData),
  createTempFolder: (folderData) =>
    ipcRenderer.invoke("create-temp-folder", folderData),
  startDragToDesktop: (dragData) =>
    ipcRenderer.invoke("start-drag-to-desktop", dragData),
  startDragFiles: (tempIds) => ipcRenderer.send("start-drag-files", tempIds),
  cleanupTempFile: (tempId) => ipcRenderer.invoke("cleanup-temp-file", tempId),
  copyTempFiles: (tempId) => ipcRenderer.invoke("copy-temp-files", tempId),

  // Shells the user added. Main asks for the program in its own dialog.
  localShells: {
    add: (shell) => ipcRenderer.invoke("local-shells-add", shell),
    remove: (id) => ipcRenderer.invoke("local-shells-remove", id),
  },

  // Native web views placed over an element of the page (WebContentsView).
  embeddedView: {
    open: (options) => ipcRenderer.invoke("embedded-view-open", options),
    setBounds: (id, bounds) =>
      ipcRenderer.invoke("embedded-view-bounds", id, bounds),
    setVisible: (id, visible) =>
      ipcRenderer.invoke("embedded-view-visible", id, visible),
    close: (id) => ipcRenderer.invoke("embedded-view-close", id),
    navigate: (id, action) =>
      ipcRenderer.invoke("embedded-view-navigate", id, action),
    signIn: (id, username, password) =>
      ipcRenderer.invoke("embedded-view-sign-in", id, username, password),
    onLogin: (callback) => listen("embedded-view-login", callback),
  },

  invoke: invokeAllowed,
};
contextBridge.exposeInMainWorld("electronAPI", electronAPI);

/** @type {import("../src/types/desktop-bridge.js").DesktopClipboard} */
const electronClipboard = {
  writeText: (text) => ipcRenderer.invoke("clipboard-write-text", text),
  writeSecret: (text, seconds) =>
    ipcRenderer.invoke("clipboard-write-secret", text, seconds),
  readText: () => ipcRenderer.invoke("clipboard-read-text"),
};
contextBridge.exposeInMainWorld("electronClipboard", electronClipboard);
