// The app's one main window, and what its page may do.

const path = require("path");
const appProtocol = require("./app-protocol.cjs");
const { closeAction, stockGnome } = require("./app-quit.cjs");
const { reloadAfterCrash } = require("./page-crash.cjs");
const {
  restorePlace,
  placeOf,
  MIN_WIDTH,
  MIN_HEIGHT,
} = require("./window-place.cjs");

const DEV_APP_ORIGIN = "http://localhost:5173";
const SESSION_PARTITION = "persist:termix";

// The height of the title bar the app draws itself. The page uses the same
// number, so the bar and the window controls always line up.
const TITLE_BAR_HEIGHT = 28;

// The page's own needs: the clipboard, and full screen and the other screens
// for a remote desktop.
const PAGE_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-write",
  "clipboard-sanitized-write",
  "fullscreen",
  "keyboardLock",
  "window-management",
]);

/**
 * An RDP session can send the microphone. Only the page itself may ask, never
 * a plugin or another site in a frame, and never for the camera.
 * @param {{ isMainFrame?: boolean, requestingUrl?: string, mediaType?: string, mediaTypes?: string[] } | undefined} details
 * @param {boolean} isDev
 */
function isOwnMicrophone(details, isDev) {
  const kinds = details?.mediaTypes ?? [details?.mediaType];
  return (
    details?.isMainFrame === true &&
    isOwnPageUrl(details.requestingUrl ?? "", isDev) &&
    kinds.length === 1 &&
    kinds[0] === "audio"
  );
}

/** @type {Partial<Record<NodeJS.Platform, string>>} */
const PLATFORM_NAMES = { win32: "Windows", darwin: "macOS" };

/** @param {Pick<import("electron").App, "getVersion">} app */
function desktopUserAgent(app) {
  const platform = PLATFORM_NAMES[process.platform] ?? "Linux";
  return `Termix-Desktop/${app.getVersion()} (${platform}; Electron/${process.versions.electron})`;
}

/**
 * A web link the user may open in their browser: http(s), no login in it.
 * @param {string} value
 */
function isExternalLinkUrl(value) {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/**
 * Whether an address is the app's own page.
 * @param {string} url
 * @param {boolean} isDev
 */
function isOwnPageUrl(url, isDev) {
  if (!isDev) return appProtocol.isAppUrl(url);
  try {
    return new URL(url).origin === DEV_APP_ORIGIN;
  } catch {
    return false;
  }
}

/**
 * A terminal moved into its own window: the app's page asking for it.
 * @param {string} value
 * @param {boolean} isDev
 */
function isPopoutUrl(value, isDev) {
  if (!isOwnPageUrl(value, isDev)) return false;
  const params = new URL(value).searchParams;
  return params.get("view") === "terminal" && params.get("popout") === "1";
}

/**
 * An extra monitor of a remote desktop: an empty window the page draws in.
 * The name matches WINDOW_NAME in the page's monitor-windows.ts.
 * @param {string} url
 * @param {string | undefined} frameName
 */
function isMonitorWindow(url, frameName) {
  return (
    url === "about:blank" && /^termix-monitor-[\d-]+$/.test(frameName ?? "")
  );
}

/**
 * The main window while it is open.
 * @param {Pick<import("./types").AppState, "mainWindow">} state
 */
function openWindow({ mainWindow }) {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

/**
 * What a window that started hidden still has to become. Maximize and full
 * screen would show it, so they wait for the first time it gets focus.
 * @type {WeakMap<object, Pick<import("./types").WindowPlace, "maximized" | "fullScreen">>}
 */
const waiting = new WeakMap();

/**
 * @param {import("electron").BrowserWindow} window
 * @param {import("./types").WindowPlace | null} place
 * @param {boolean} hidden
 */
function restoreShape(window, place, hidden) {
  if (!place) return;
  const { maximized, fullScreen } = place;
  if (!maximized && !fullScreen) return;
  const apply = () => {
    waiting.delete(window);
    if (maximized) window.maximize();
    if (fullScreen) window.setFullScreen(true);
  };
  if (!hidden) return apply();
  waiting.set(window, { maximized, fullScreen });
  window.once("focus", apply);
}

/**
 * @param {import("electron").BrowserWindow | null} window
 * @param {Pick<import("./types").DesktopSettingsStore, "saveDesktopSettings">} desktopSettings
 * @param {import("./types").Log} log
 */
function saveWindowPlace(window, desktopSettings, log) {
  if (!window) return;
  try {
    desktopSettings.saveDesktopSettings({
      windowPlace: { ...placeOf(window), ...waiting.get(window) },
    });
  } catch (error) {
    log("Could not save the window place:", String(error));
  }
}

/**
 * Sends to the page, when there is one.
 * @param {Pick<import("./types").AppState, "mainWindow">} state
 * @param {string} channel
 * @param {unknown} value
 */
function sendToPage(state, channel, value) {
  openWindow(state)?.webContents.send(channel, value);
}

/**
 * Brings the main window to the front, or the lock window while the app is
 * locked. False when there is none.
 * @param {Pick<import("./types").AppState, "mainWindow" | "appLock">} state
 */
function showMainWindow(state) {
  if (state.appLock?.isLocked()) {
    state.appLock.show();
    return true;
  }
  const window = openWindow(state);
  if (!window) return false;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return true;
}

/**
 * Hides a window. A full screen one on macOS leaves its black space behind
 * when it is hidden, so it goes back to a normal one first, unseen.
 * @param {import("electron").BrowserWindow} window
 * @param {NodeJS.Platform} platform
 * @param {() => void} [onHidden]
 */
function hideWindow(window, platform, onHidden) {
  if (platform !== "darwin" || !window.isFullScreen()) {
    window.hide();
    onHidden?.();
    return;
  }
  window.setOpacity(0);
  window.once("leave-full-screen", () => {
    if (window.isDestroyed()) return;
    window.hide();
    window.setOpacity(1);
    onHidden?.();
  });
  window.setFullScreen(false);
}

/**
 * Whether the app-drawn title bar shows in a window. Only the main window
 * hides the native bar, and in full screen macOS hides the traffic lights,
 * so the bar goes away there too.
 * @param {Pick<import("./types").AppState, "mainWindow">} state
 * @param {import("electron").BrowserWindow | null} window
 */
function titleBarVisible(state, window) {
  return !!window && window === state.mainWindow && !window.isFullScreen();
}

/**
 * Any web contents nothing else sets up gets no webviews and no windows.
 * @param {import("electron").App} app
 */
function lockDownWebContents(app) {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "BrowserWindow" | "dialog" | "screen" | "shell" | "systemPreferences">,
 *   state: import("./types").AppState,
 *   appRoot: string,
 *   isDev: boolean,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings" | "saveDesktopSettings">,
 *   requestHeaders: { attach: (session: import("electron").Session) => void },
 *   embeddedViews: Pick<import("./types").EmbeddedViews, "destroyAll">,
 *   links: Pick<import("./types").LinkQueue, "detach">,
 *   onHidden: () => void,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 *   env?: NodeJS.ProcessEnv,
 * }} deps
 */
function createMainWindow({
  electron: { app, BrowserWindow, dialog, screen, shell, systemPreferences },
  state,
  appRoot,
  isDev,
  desktopSettings,
  requestHeaders,
  embeddedViews,
  links,
  onHidden,
  log,
  platform = process.platform,
  env = process.env,
}) {
  const isMac = platform === "darwin";

  function savedPlace() {
    try {
      return restorePlace(
        desktopSettings.getDesktopSettings().windowPlace,
        screen.getAllDisplays().map((display) => display.workArea),
      );
    } catch (error) {
      log("Could not read the saved window place:", String(error));
      return null;
    }
  }

  /** @param {import("electron").BrowserWindow} window */
  function onClose(window) {
    window.on("close", (event) => {
      saveWindowPlace(window, desktopSettings, log);
      const action = closeAction({
        isQuitting: state.isQuitting,
        hasTray: !!state.tray && !state.tray.isDestroyed(),
        platform,
        env,
        closeToTray: desktopSettings.getDesktopSettings().closeToTray,
      });
      if (action === "quit") {
        state.isQuitting = true;
        app.quit();
      } else if (action === "hide") {
        event.preventDefault();
        hideWindow(window, platform, onHidden);
      }
    });
    // Windows signs out or shuts down without closing the window.
    window.on("session-end", () =>
      saveWindowPlace(window, desktopSettings, log),
    );
    window.on("closed", () => {
      // A moved tab's window never outlives the app's own.
      for (const popout of state.popouts) {
        if (!popout.isDestroyed()) popout.destroy();
      }
      state.popouts.clear();
      embeddedViews.destroyAll();
      links.detach();
      state.mainWindow = null;
    });
  }

  const icon = path.join(
    appRoot,
    "public",
    platform === "win32" ? "icon.ico" : "icon.png",
  );
  const webPreferences = () => ({
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    preload: path.join(__dirname, "preload.js"),
    additionalArguments: [`--termix-backend-port=${state.backendPort}`],
    partition: SESSION_PARTITION,
    allowRunningInsecureContent: false,
    webviewTag: false,
    offscreen: false,
  });

  /**
   * @param {import("electron").WebContents} contents
   * @param {boolean} popouts whether this page may open windows of its own
   */
  function guardNavigation(contents, popouts) {
    // Links open in the system browser; the only window the app opens of its
    // own are for a terminal moved out of the main one and extra monitors.
    contents.setWindowOpenHandler(({ url, frameName }) => {
      const isMonitor = isMonitorWindow(url, frameName);
      if (popouts && (isMonitor || isPopoutUrl(url, isDev))) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            title: "Termix",
            titleBarStyle: "default",
            titleBarOverlay: false,
            autoHideMenuBar: true,
            minWidth: 400,
            minHeight: 240,
            icon,
            webPreferences: isMonitor
              ? { ...webPreferences(), preload: undefined }
              : webPreferences(),
          },
        };
      }
      if (isExternalLinkUrl(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    // Frames inside the page (a linked server's login) move on their own.
    /** @param {import("electron").Event<{ url: string, isMainFrame: boolean }>} event */
    const stayOnPage = (event) => {
      if (event.isMainFrame === false) return;
      if (!isOwnPageUrl(event.url, isDev)) event.preventDefault();
    };
    contents.on("will-navigate", stayOnPage);
    contents.on("will-redirect", stayOnPage);
  }

  /** @param {import("electron").BrowserWindow} popout */
  function adoptPopout(popout) {
    state.popouts.add(popout);
    if (!isMac) popout.setMenuBarVisibility(false);
    popout.webContents.setUserAgent(desktopUserAgent(app));
    guardNavigation(popout.webContents, false);
    // Closing it returns the tab, so the page's guard never holds it open.
    popout.webContents.on("will-prevent-unload", (event) =>
      event.preventDefault(),
    );
    // Its tab goes back to the main window.
    popout.webContents.on("render-process-gone", () => popout.destroy());
    popout.on("closed", () => state.popouts.delete(popout));
  }

  /**
   * A page that keeps dying would only flicker, so it asks.
   * @param {import("electron").BrowserWindow} window
   */
  async function askAfterCrashes(window) {
    const { response } = await dialog.showMessageBox(window, {
      type: "error",
      message: "Termix stopped working several times",
      detail: "Load it again, or quit and start it later.",
      buttons: ["Load again", "Quit"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 1) {
      state.isQuitting = true;
      app.quit();
    } else if (!window.isDestroyed()) {
      window.webContents.reload();
    }
  }

  /**
   * @param {{ hidden?: boolean }} [options] hidden starts in the tray, or
   * minimized where there is none
   */
  return function createWindow({ hidden = false } = {}) {
    if (!state.canOpenWindow) return;
    const place = savedPlace();
    const window = new BrowserWindow({
      width: place?.width ?? 1200,
      height: place?.height ?? 800,
      ...(place ? { x: place.x, y: place.y } : {}),
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      title: "Termix",
      // The app draws its own title bar so it follows the active theme. macOS
      // keeps the traffic lights on top of it, Windows and Linux get the
      // native controls as an overlay whose colors the page keeps in sync.
      titleBarStyle: isMac ? "hiddenInset" : "hidden",
      ...(isMac
        ? { trafficLightPosition: { x: 12, y: 8 } }
        : {
            titleBarOverlay: {
              color: "#0f0f14",
              symbolColor: "#e6e6ea",
              height: TITLE_BAR_HEIGHT,
            },
          }),
      icon,
      webPreferences: webPreferences(),
      show: !hidden,
    });
    state.mainWindow = window;
    restoreShape(window, place, hidden);
    if (!isMac) window.setMenuBarVisibility(false);

    const { webContents: contents } = window;
    /** @type {(from: import("electron").WebContents | null, details: any) => boolean} */
    const mayListen = (from, details) =>
      from === contents &&
      !state.appLock?.isLocked() &&
      isOwnMicrophone(details, isDev);
    contents.session.setPermissionRequestHandler(
      (from, permission, callback, details) => {
        if (permission !== "media") {
          callback(PAGE_PERMISSIONS.has(permission));
        } else if (!mayListen(from, details)) {
          callback(false);
        } else if (isMac) {
          // macOS asks for the app once, on top of what the page may do.
          systemPreferences
            .askForMediaAccess("microphone")
            .then(callback, () => callback(false));
        } else {
          callback(true);
        }
      },
    );
    contents.session.setPermissionCheckHandler(
      (from, permission, _origin, details) =>
        permission === "media"
          ? mayListen(from, details)
          : PAGE_PERMISSIONS.has(permission),
    );
    contents.setUserAgent(desktopUserAgent(app));
    // Before the page loads, so its first request already carries the login.
    requestHeaders.attach(contents.session);
    guardNavigation(contents, true);
    contents.on("did-create-window", adoptPopout);
    onClose(window);
    reloadAfterCrash({
      window,
      log,
      onGivenUp: () =>
        void askAfterCrashes(window).catch((error) =>
          log("Could not ask about the crash:", String(error)),
        ),
    });

    contents.on("did-fail-load", (_event, code, description, url) =>
      log("Failed to load:", code, description, url),
    );
    contents.on("will-prevent-unload", (event) => {
      // Explicit Quit must not be vetoed by the page's connection guard. In
      // this Electron event, preventDefault allows the unload to proceed.
      if (state.isQuitting) event.preventDefault();
    });
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        embeddedViews.destroyAll();
        // Links wait until the new page asks for them.
        links.detach();
      }
    });

    const sendTitleBarVisible = () =>
      sendToPage(
        state,
        "title-bar-visible-changed",
        titleBarVisible(state, openWindow(state)),
      );
    window.on("enter-full-screen", sendTitleBarVisible);
    window.on("leave-full-screen", sendTitleBarVisible);
    if (hidden) {
      // Stock GNOME and a missing tray leave no way back to a hidden window.
      const hasTray = state.tray && !stockGnome(platform, env);
      if (!hasTray && !isMac) window.minimize();
    }

    void window
      .loadURL(isDev ? DEV_APP_ORIGIN : appProtocol.APP_INDEX_URL)
      .catch((error) => log("Failed to load the page:", String(error)));
    if (isDev) contents.openDevTools();
  };
}

module.exports = {
  SESSION_PARTITION,
  createMainWindow,
  desktopUserAgent,
  hideWindow,
  isExternalLinkUrl,
  isMonitorWindow,
  isOwnPageUrl,
  isPopoutUrl,
  lockDownWebContents,
  openWindow,
  saveWindowPlace,
  sendToPage,
  showMainWindow,
  titleBarVisible,
};
