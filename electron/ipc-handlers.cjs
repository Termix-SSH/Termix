// What the page may ask main for. Every channel goes through the guard,
// which checks the caller and the arguments (ipc-guard.cjs, ipc-args.cjs).

const linkedServer = require("./linked-server.cjs");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { restartApp } = require("./app-quit.cjs");
const { isPluginDownloadUrl } = require("./local-backend.cjs");
const { readLogTail } = require("./log-tail.cjs");
const { cookieRemovalUrl } = require("./login-cookies.cjs");
const {
  openWindow,
  sendToPage,
  titleBarVisible,
} = require("./main-window.cjs");
const { signInThroughProxy } = require("./proxy-login.cjs");
const {
  isCallbackState,
  isExternalLoginUrl,
  isCallbackPort,
  waitForExternalLogin,
} = require("./external-login.cjs");
const { errorMessage } = require("./error-text.cjs");

/**
 * @typedef {object} IpcDeps
 * @property {import("./types").ElectronModule} electron
 * @property {import("./types").IpcGuard} ipc
 * @property {import("./types").AppState} state
 * @property {import("./types").DesktopSettingsStore} desktopSettings
 * @property {import("./types").SettingsFile} settingsFile
 * @property {import("./types").EmbeddedViews} embeddedViews
 * @property {import("./types").KeptWebLogins} keptWebLogins
 * @property {import("./types").LoginCookies} loginCookies
 * @property {import("./types").BackendService} backend
 * @property {import("./types").TempFiles} tempFiles
 * @property {import("./types").SecretClipboard} secretClipboard
 * @property {import("./types").LinkQueue} links
 * @property {import("./types").LinkSchemes} linkSchemes
 * @property {import("./types").AppTray} appTray
 * @property {import("./types").LocalShells} localShells
 * @property {import("./types").AppLock} appLock
 * @property {import("./types").SystemFeatures} system
 * @property {() => import("./types").AppUpdater | null} getUpdater
 * @property {string} logFile
 * @property {import("./types").Log} log
 */

/** @param {IpcDeps} deps */
function registerEmbeddedViews({ ipc, embeddedViews }) {
  ipc.handle("embedded-view-open", (_event, options) =>
    embeddedViews.open(options),
  );
  ipc.handle("embedded-view-bounds", (_event, id, bounds) => {
    embeddedViews.setBounds(id, bounds);
  });
  ipc.handle("embedded-view-visible", (_event, id, visible) => {
    embeddedViews.setVisible(id, visible);
  });
  ipc.handle("embedded-view-close", (_event, id) => {
    embeddedViews.destroy(id);
  });
  ipc.handle("embedded-view-navigate", (_event, id, action) => {
    embeddedViews.navigate(id, action);
  });
  ipc.handle("embedded-view-sign-in", (_event, id, username, password) => {
    embeddedViews.signIn(id, username, password);
  });
}

/** @param {IpcDeps} deps */
function registerWindow({ electron, ipc, state, links, log }) {
  // The main window and the extra ones (isolated views, sign-in) each answer
  // for themselves.
  /** @param {import("electron").IpcMainInvokeEvent} event */
  const windowFor = (event) => {
    const window = electron.BrowserWindow.fromWebContents(event.sender);
    return window && !window.isDestroyed() ? window : openWindow(state);
  };

  ipc.handle("get-title-bar-visible", (event) =>
    titleBarVisible(state, windowFor(event)),
  );
  // Keeps the window controls the system draws (Windows and Linux) in the
  // colors of the theme.
  ipc.handle("set-title-bar-overlay", (event, colors) => {
    const window = windowFor(event);
    if (!window || process.platform === "darwin") return;
    if (Object.keys(colors).length === 0) return;
    try {
      window.setTitleBarOverlay(colors);
    } catch (error) {
      log("setTitleBarOverlay failed:", error);
    }
  });
  // The page asks once it listens, and gets the links that came first.
  ipc.handle("deep-link:take", () => {
    links.attach((link) => sendToPage(state, "deep-link", link));
    return links.take();
  });
}

/** @param {IpcDeps} deps */
function registerAppInfo({
  electron: { app, shell },
  ipc,
  state,
  backend,
  logFile,
  getUpdater,
}) {
  ipc.handle("get-app-version", () => app.getVersion());
  ipc.handle("get-platform", () => process.platform);
  // True when a screen reader or other assistive tool is running.
  ipc.handle("screen-reader-active", () => app.accessibilitySupportEnabled);
  ipc.handle("get-embedded-server-status", () => backend.status());

  ipc.handle("diagnostics-desktop-log", () => readLogTail(fs, logFile));
  // The failure screen's buttons.
  ipc.handle("restart-app", () => restartApp(app, state));
  ipc.handle("open-log-folder", async () => {
    const error = await shell.openPath(path.dirname(logFile));
    return error ? { success: false, error } : { success: true };
  });

  ipc.handle(
    "desktop-update-get-state",
    () => getUpdater()?.getState() ?? null,
  );
  ipc.handle("desktop-update-check", () => getUpdater()?.check() ?? null);
  ipc.handle("desktop-update-download", () => getUpdater()?.download() ?? null);
  ipc.handle("desktop-update-install", () => getUpdater()?.install() ?? false);
  ipc.handle(
    "desktop-update-set-mode",
    (_event, mode) => getUpdater()?.setMode(mode) ?? null,
  );
}

/** @param {IpcDeps} deps */
function registerLogins({
  electron: { BrowserWindow, dialog, session, shell },
  ipc,
  state,
  desktopSettings,
  embeddedViews,
  keptWebLogins,
  loginCookies,
  linkSchemes,
  system,
  log,
}) {
  /**
   * Main has no translations, so like the certificate prompt this is English.
   * @param {import("./types").ClearResult | null | undefined} result
   * @param {boolean} turnedOff
   */
  function warnNotCleared(result, turnedOff) {
    if (!result || (result.cleared && result.saved)) return;
    let settingSaved = true;
    if (turnedOff) {
      try {
        desktopSettings.saveDesktopSettings({ keepWebLogins: false });
      } catch (error) {
        settingSaved = false;
        log("[web-logins] could not turn the setting off:", String(error));
      }
    }
    const lines = [
      "Termix could not clear all the web page logins it saved.",
      turnedOff && settingSaved
        ? 'It turned off "Keep logins of web pages after restart". Termix tries to clear them again the next time you sign out.'
        : "Termix tries to clear them again the next time you sign out.",
    ];
    if (!result.saved || !settingSaved) {
      lines.push("Saved logins may still work after a restart.");
    }
    const window = openWindow(state);
    if (!window) return;
    void dialog.showMessageBox(window, {
      type: "warning",
      message: "Saved web page logins were not cleared",
      detail: lines.join(" "),
    });
  }

  // Desktop-only settings, such as whether hosts connect from this device or
  // through the linked server by default.
  ipc.handle("get-desktop-settings", () => ({
    ...desktopSettings.getDesktopSettings(),
    // False when the OS has no protected storage, so nothing can be kept.
    keepWebLoginsAvailable: keptWebLogins.available(),
  }));
  ipc.handle("save-desktop-settings", async (_event, settings) => {
    const picked = desktopSettings.rendererSettings(settings);
    if (picked.keepWebLogins === true && !keptWebLogins.available()) {
      return { success: false, error: "No protected storage on this device" };
    }
    const wasKeeping =
      desktopSettings.getDesktopSettings().keepWebLogins === true;
    const result = desktopSettings.saveDesktopSettings(picked);
    if (wasKeeping && picked.keepWebLogins === false) {
      warnNotCleared(await embeddedViews.forgetKeptLogins(), false);
    }
    const linked = await linkSchemes.apply(picked);
    return linked.pickInSystem ? { ...result, ...linked } : result;
  });

  ipc.handle("clear-session-cookies", async () => {
    system.onSignOut();
    // First, so a failure in the cookie work below cannot skip it: logins
    // kept in embedded views end with the Termix login.
    try {
      void embeddedViews
        .forgetSessions()
        .then((kept) => warnNotCleared(kept, true))
        .catch((error) => log("[web-logins] clearing failed:", String(error)));
    } catch (error) {
      log("Failed to forget embedded view sessions:", String(error));
    }
    try {
      loginCookies.clear();
      const cookies = openWindow(state)?.webContents.session.cookies;
      for (const cookie of (await cookies?.get({})) ?? []) {
        await cookies?.remove(cookieRemovalUrl(cookie), cookie.name);
      }
    } catch (error) {
      log("Failed to clear session cookies:", String(error));
    }
  });

  // External login through the system browser (RFC 8252).
  ipc.handle(
    "external-browser-login",
    async (_event, authUrl, callbackPort, callbackState) => {
      if (!isExternalLoginUrl(authUrl)) {
        return { success: false, error: "Invalid authentication URL" };
      }
      if (!isCallbackPort(callbackPort)) {
        return { success: false, error: "Invalid callback port" };
      }
      if (callbackState !== undefined && !isCallbackState(callbackState)) {
        return { success: false, error: "Invalid callback state" };
      }
      return waitForExternalLogin({
        port: callbackPort,
        state: callbackState,
        openBrowser: () => shell.openExternal(authUrl),
        log,
      });
    },
  );
  ipc.handle("set-sign-in-server", (_event, serverUrl) =>
    linkedServer.setSignInServer(serverUrl),
  );
  // Signs in to a login proxy in front of a server and hands back its cookies.
  ipc.handle("proxy-sign-in", (_event, serverUrl, title) =>
    signInThroughProxy({
      BrowserWindow,
      session,
      parent: state.mainWindow,
      serverUrl,
      title,
    }),
  );
}

/** @param {IpcDeps} deps */
function registerSettings({ ipc, desktopSettings, settingsFile, appTray }) {
  ipc.handle("get-setting", (_event, key) => {
    try {
      return settingsFile.read(key);
    } catch (error) {
      console.error("Error reading setting:", error);
      return null;
    }
  });
  ipc.handle("set-setting", (_event, key, value) =>
    settingsFile.write(key, value),
  );
  // The server an older version of the app was pointed at, offered again when
  // linking so upgraded installs do not have to look it up.
  ipc.handle("get-previous-server-url", () => ({
    serverUrl: desktopSettings.getPreviousServerUrl(),
  }));
  ipc.on("set-tray-notice-text", (_event, text) => appTray.setNoticeText(text));
}

/** @param {IpcDeps} deps */
function registerFiles({
  electron: { clipboard, ClipboardItem, dialog, nativeImage },
  ipc,
  state,
  settingsFile,
  tempFiles,
  secretClipboard,
  log,
}) {
  ipc.handle("clipboard-write-text", (_event, text) => {
    clipboard.writeText(text);
    return true;
  });
  ipc.handle("clipboard-write-secret", (_event, text, seconds) =>
    secretClipboard.write(text, seconds),
  );
  ipc.handle("clipboard-read-text", () => clipboard.readText());

  // A plugin's big download: the browser saves it straight from the backend.
  ipc.handle("download-url", (_event, url) => {
    const window = openWindow(state);
    if (!window || !isPluginDownloadUrl(url, state.backendPort)) return false;
    window.webContents.downloadURL(url);
    return true;
  });

  ipc.handle("show-save-dialog", async (_event, options) => {
    const window = openWindow(state);
    return window
      ? dialog.showSaveDialog(window, options)
      : dialog.showSaveDialog(options);
  });
  ipc.handle("show-open-dialog", async (_event, options) => {
    const window = openWindow(state);
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    settingsFile.pickedPaths(result.filePaths);
    return result;
  });

  /**
   * @template {object} T
   * @param {() => T} work
   * @returns {({ success: true } & T) | { success: false, error: string }}
   */
  const answer = (work) => {
    try {
      return { success: true, ...work() };
    } catch (error) {
      return { success: false, error: errorMessage(error) };
    }
  };
  ipc.handle("create-temp-file", (_event, file) =>
    answer(() =>
      tempFiles.createTempFile(file.fileName, file.content, file.encoding),
    ),
  );
  ipc.handle("create-temp-folder", (_event, folder) =>
    answer(() => tempFiles.createTempFolder(folder.folderName, folder.files)),
  );
  ipc.handle("cleanup-temp-file", (_event, tempId) =>
    answer(() => {
      tempFiles.cleanupTempFile(tempId);
      return {};
    }),
  );

  ipc.handle("copy-temp-files", async (_event, tempId) => {
    try {
      const folder = tempFiles.getTempPath(tempId);
      if (!folder) throw new Error("Temporary files not found");
      // Electron turns the list into copied files on every system.
      const files = fs
        .readdirSync(folder)
        .map((name) => pathToFileURL(path.join(folder, name)).href);
      await clipboard.write([
        new ClipboardItem({ "text/uri-list": files.join("\r\n") }),
      ]);
      return { success: true };
    } catch (error) {
      return { success: false, error: errorMessage(error) };
    }
  });

  // Windows cancels a drag with an empty icon.
  const dragIcon = () =>
    nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 0x99), {
      width: 16,
      height: 16,
    });
  ipc.handle("start-drag-to-desktop", (event, { tempId }) =>
    answer(() => {
      const file = tempFiles.getTempPath(tempId);
      if (!file) throw new Error("Temporary file not found");
      event.sender.startDrag({ file, icon: dragIcon() });
      return {};
    }),
  );
  // Must run synchronously inside the page's dragstart, files must exist.
  ipc.on("start-drag-files", (event, /** @type {string[]} */ tempIds) => {
    try {
      const files = tempIds
        .map((id) => tempFiles.getTempPath(id))
        .filter((file) => file !== undefined)
        .filter((file) => fs.existsSync(file));
      if (files.length === 0) return;
      event.sender.startDrag({ file: files[0], files, icon: dragIcon() });
    } catch (error) {
      log("Failed to start drag:", errorMessage(error));
    }
  });
}

// Shells of the local terminal. Adding one asks on this computer, in main.
/** @param {IpcDeps} deps */
function registerLocalShells({ electron, ipc, state, localShells }) {
  ipc.handle("local-shells-add", async (event, shell) => {
    const window =
      electron.BrowserWindow.fromWebContents(event.sender) ?? openWindow(state);
    return window ? localShells.add(window, shell) : { reason: "cancelled" };
  });
  ipc.handle("local-shells-remove", (_event, id) => {
    localShells.remove(id);
  });
}

// Setting the app lock up. Opening it again is the lock window's own work
// (app-lock-window.cjs), and the guard refuses all of these while locked.
/** @param {IpcDeps} deps */
function registerAppLock({ ipc, appLock }) {
  ipc.handle("app-lock:get", () => appLock.settings());
  ipc.handle("app-lock:lock", () => appLock.lock());
  ipc.handle("app-lock:set-pin", (_event, next, current) =>
    appLock.setPin(next, current),
  );
  ipc.handle("app-lock:turn-off", (_event, pin) => appLock.turnOff(pin));
  ipc.handle("app-lock:choose", (_event, choices) => appLock.choose(choices));
  ipc.on("app-lock:look", (_event, look) => appLock.setLook(look));
}

/** @param {IpcDeps} deps */
function registerSystemFeatures({ ipc, system }) {
  ipc.handle("system-features:get", () => system.get());
  ipc.handle("system-features:set", (_event, changes) => system.set(changes));
  ipc.on("system-features:hosts", (_event, hosts) =>
    system.hostShortcuts.setHosts(hosts),
  );
  ipc.on("system-features:texts", (_event, texts) => system.setTexts(texts));
}

/** @param {IpcDeps} deps */
function registerIpcHandlers(deps) {
  registerEmbeddedViews(deps);
  registerWindow(deps);
  registerAppInfo(deps);
  registerLogins(deps);
  registerSettings(deps);
  registerFiles(deps);
  registerLocalShells(deps);
  registerAppLock(deps);
  registerSystemFeatures(deps);
}

module.exports = { registerIpcHandlers };
