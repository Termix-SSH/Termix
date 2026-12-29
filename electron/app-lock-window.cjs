// The window shown while the app is locked. It has its own page, session and
// preload script, and nothing of the app in it.

const fs = require("fs");
const path = require("path");
const { closeAction } = require("./app-quit.cjs");
const { HELLO_HOST, HELLO_ORIGIN } = require("./app-lock-hello.cjs");
const { createIpcGuard, validators: v } = require("./ipc-guard.cjs");
const { reloadAfterCrash } = require("./page-crash.cjs");
const { MIN_HEIGHT, MIN_WIDTH } = require("./window-place.cjs");

const PAGE_URL = `${HELLO_ORIGIN}/`;
const PAGE_DIR = path.join(__dirname, "lock-page");
/** @type {Record<string, [file: string, type: string]>} */
const PAGE_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/lock.css": ["lock.css", "text/css; charset=utf-8"],
  "/lock.js": ["lock.js", "text/javascript; charset=utf-8"],
};
const PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** @type {Record<string, (...args: any[]) => unknown[]>} */
const ARGS = {
  "lock-page:pin": (pin) => [v.string(pin, { max: 64, name: "pin" })],
  "lock-page:hello-unlock": (answer) => [v.plainObject(answer, "answer")],
  "lock-page:hello-created": (answer) => [
    answer === null ? null : v.plainObject(answer, "answer"),
  ],
};

/**
 * WebAuthn needs an https page, so the files are served under a name that is
 * only ever answered from here.
 * @param {Request} request
 */
function servePage(request) {
  const url = new URL(request.url);
  const file =
    request.method === "GET" && url.host === HELLO_HOST
      ? PAGE_FILES[url.pathname]
      : undefined;
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(fs.readFileSync(path.join(PAGE_DIR, file[0])), {
    headers: {
      "Content-Type": file[1],
      "Content-Security-Policy": PAGE_CSP,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "BrowserWindow" | "ipcMain" | "session">,
 *   state: import("./types").AppState,
 *   appRoot: string,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings">,
 *   getColors: () => import("./types").AppLockColors,
 *   actions: Record<string, (input?: any) => unknown>,
 *   log: import("./types").Log,
 *   platform: NodeJS.Platform,
 * }} deps
 */
function createAppLockWindow({
  electron: { app, BrowserWindow, ipcMain, session },
  state,
  appRoot,
  desktopSettings,
  getColors,
  actions,
  log,
  platform,
}) {
  /** @type {import("electron").BrowserWindow | null} */
  let window = null;
  let served = false;
  /** It already shows inside its constructor, before it has a name here. */
  let opening = false;

  // Only this window's own page may use these, and only while it is there.
  const ipc = createIpcGuard({
    ipcMain,
    getMainWindow: () => window,
    isAppUrl: (url) => url === PAGE_URL,
    args: ARGS,
    log,
  });
  for (const [channel, action] of Object.entries(actions)) {
    ipc.handle(
      channel,
      ARGS[channel] ? (_event, input) => action(input) : () => action(),
    );
  }

  function pageSession() {
    const own = session.fromPartition("app-lock", { cache: false });
    if (!served) {
      served = true;
      own.protocol.handle("https", servePage);
      own.webRequest.onBeforeRequest(({ url }, callback) =>
        callback({ cancel: !url.startsWith(PAGE_URL) }),
      );
      own.setPermissionRequestHandler((_contents, _permission, callback) =>
        callback(false),
      );
      own.setPermissionCheckHandler(() => false);
    }
    return own;
  }

  /** Where the main window is, so the lock covers the same place. */
  function place() {
    const main = state.mainWindow;
    const saved =
      main && !main.isDestroyed()
        ? { ...main.getNormalBounds(), maximized: main.isMaximized() }
        : null;
    return saved ?? { width: 1200, height: 800, maximized: false };
  }

  /** @param {import("electron").BrowserWindow} lock */
  function onClose(lock) {
    lock.on("close", (event) => {
      const action = closeAction({
        isQuitting: state.isQuitting,
        hasTray: !!state.tray && !state.tray.isDestroyed(),
        platform,
        env: process.env,
        closeToTray: desktopSettings.getDesktopSettings().closeToTray,
      });
      if (action === "hide") {
        event.preventDefault();
        lock.hide();
      } else if (platform !== "darwin" || action === "quit") {
        // The hidden windows behind it would keep the app running unseen.
        state.isQuitting = true;
        app.quit();
      }
    });
    lock.on("closed", () => {
      if (window === lock) window = null;
    });
  }

  function open() {
    const { maximized, ...bounds } = place();
    const { background, text } = getColors();
    const isMac = platform === "darwin";
    opening = true;
    const lock = new BrowserWindow({
      ...bounds,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      title: "Termix",
      backgroundColor: background,
      titleBarStyle: isMac ? "hiddenInset" : "hidden",
      ...(isMac
        ? { trafficLightPosition: { x: 12, y: 8 } }
        : {
            titleBarOverlay: {
              color: background,
              symbolColor: text,
              height: 28,
            },
          }),
      icon: path.join(
        appRoot,
        "public",
        platform === "win32" ? "icon.ico" : "icon.png",
      ),
      webPreferences: {
        session: pageSession(),
        preload: path.join(PAGE_DIR, "preload.js"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        devTools: false,
      },
    });
    window = lock;
    opening = false;
    if (maximized) lock.maximize();
    if (!isMac) lock.setMenuBarVisibility(false);
    lock.webContents.on("will-navigate", (event) => event.preventDefault());
    onClose(lock);
    reloadAfterCrash({ window: lock, log });
    void lock
      .loadURL(PAGE_URL)
      .catch((error) => log("[lock] page failed to load:", String(error)));
  }

  function show() {
    if (!window || window.isDestroyed()) {
      open();
      return;
    }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  return {
    /** @param {import("electron").BrowserWindow} other */
    is: (other) => opening || (window !== null && other === window),

    show,

    /** The tray icon's click. */
    toggle() {
      if (window?.isVisible()) window.hide();
      else show();
    },

    destroy() {
      if (window && !window.isDestroyed()) window.destroy();
      window = null;
    },
  };
}

module.exports = { createAppLockWindow, servePage };
