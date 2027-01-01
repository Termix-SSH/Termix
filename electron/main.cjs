// The desktop app's start. Each part lives in its own file; this one makes
// them and runs them in order. The order matters: everything up to
// app.whenReady() has to happen before Chromium starts.

const electron = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { createLog, dataDirProblem, setupDataDir } = require("./app-log.cjs");
const {
  collectLinks,
  isOnlyInstance,
  registerLinkScheme,
} = require("./app-links.cjs");
const { createAppLock } = require("./app-lock.cjs");
const { createAppMenu } = require("./app-menu.cjs");
const appProtocol = require("./app-protocol.cjs");
const { getUnpackedAppRoot } = require("./backend-paths.cjs");
const { createAppTray } = require("./app-tray.cjs");
const { createBackendRequests } = require("./backend-requests.cjs");
const {
  registerCertificateEvents,
  trustSystemCertificates,
} = require("./certificates.cjs");
const { clearCacheAfterUpdate } = require("./client-cache.cjs");
const desktopSettings = require("./desktop-settings.cjs");
const { createEmbeddedViews } = require("./embedded-view.cjs");
const { IPC_ARGS } = require("./ipc-args.cjs");
const { createIpcGuard } = require("./ipc-guard.cjs");
const { createSecretClipboard } = require("./secret-clipboard.cjs");
const { registerIpcHandlers } = require("./ipc-handlers.cjs");
const { createIsolatedWindows } = require("./isolated-window.cjs");
const { createKeptWebLogins } = require("./kept-web-logins.cjs");
const { createLinkSchemes } = require("./link-schemes.cjs");
const {
  createBackendService,
  findBackendPort,
  DEFAULT_PORT,
} = require("./local-services.cjs");
const {
  createLoginCookies,
  removeStoredLoginCookies,
} = require("./login-cookies.cjs");
const {
  SESSION_PARTITION,
  createMainWindow,
  desktopUserAgent,
  isOwnPageUrl,
  lockDownWebContents,
  sendToPage,
  showMainWindow,
} = require("./main-window.cjs");
const { createRequestHeaders } = require("./request-headers.cjs");
const { createSettingsFile } = require("./settings-file.cjs");
const { createLocalShells } = require("./local-shells.cjs");
const { LOCK_FILE, startOverIfAsked } = require("./start-over.cjs");
const { applyStartupSwitches } = require("./startup-switches.cjs");
const { migrateFileStorage } = require("./storage-migrate.cjs");
const { createTempFileManager } = require("./temp-files.cjs");
const { createSystemFeatures } = require("./system-features.cjs");
const { startAppUpdater } = require("./update-service.cjs");
const { errorMessage } = require("./error-text.cjs");

const { app, BrowserWindow, protocol, safeStorage, session } = electron;

// Proves a request to the local backend comes from this app, not another
// program on the machine. New every launch, never written to disk.
const LAUNCH_SECRET = crypto.randomBytes(32).toString("hex");

trustSystemCertificates();
setupDataDir(app);

const isDev = process.env.NODE_ENV === "development" || !app.isPackaged;
const appRoot = isDev ? process.cwd() : path.join(__dirname, "..");
/** @param {string[]} parts */
const userData = (...parts) => path.join(app.getPath("userData"), ...parts);
// Said once the app is up, since no box shows before that.
const folderProblem = dataDirProblem(userData());
const logFile = userData("termix-main.log");
const log = createLog(logFile);

/** @type {import("./types").AppState} */
const state = {
  mainWindow: null,
  popouts: new Set(),
  tray: null,
  isQuitting: false,
  canOpenWindow: false,
  movingStorage: false,
  backendPort: DEFAULT_PORT,
  appLock: null,
};
const isLocked = () => state.appLock?.isLocked() === true;
/** @type {import("./types").AppUpdater | null} */
let updater = null;
/** @type {import("./types").SystemFeatures | null} */
let system = null;

applyStartupSwitches({ app, desktopSettings, log });
// The UI is served from app://termix, not file://.
appProtocol.registerAppScheme(protocol);

const getMainWindow = () => state.mainWindow;
const isolatedWindows = createIsolatedWindows({
  BrowserWindow,
  session,
  getMainWindow,
});
const keptWebLogins = createKeptWebLogins({
  fs,
  path,
  dir: userData(),
  safeStorage,
  session,
  log,
});
const embeddedViews = createEmbeddedViews({
  WebContentsView: electron.WebContentsView,
  session,
  getMainWindow,
  keptLogins: {
    enabled: () =>
      desktopSettings.getDesktopSettings().keepWebLogins === true &&
      keptWebLogins.available(),
    secret: keptWebLogins.secret,
    remember: keptWebLogins.remember,
    clear: keptWebLogins.clear,
  },
  onLogin: (id) => sendToPage(state, "embedded-view-login", id),
  log,
});
const settingsFile = createSettingsFile(userData());
const localShells = createLocalShells({
  dialog: electron.dialog,
  dir: userData(),
});
const tempFiles = createTempFileManager({
  getTempRoot: () => path.join(app.getPath("temp"), "termix"),
  log,
});
const secretClipboard = createSecretClipboard({
  clipboard: electron.clipboard,
  ClipboardItem: electron.ClipboardItem,
  log,
});
const loginCookies = createLoginCookies({
  file: userData("electron-auth-cookies.json"),
  safeStorage,
  log,
});

const handleBackendRequest = createBackendRequests({
  electron,
  isolatedWindows,
  embeddedViews,
  settingsFile,
  isLocked,
  bundledNode: () => backend.bundledNode(),
  notify: {
    show: (payload) => system?.notifications.show(payload) === true,
    clear: (origin) => system?.notifications.clear(origin),
  },
  log,
});
const backend = createBackendService({
  electron,
  state,
  appRoot,
  isDev,
  launchSecret: LAUNCH_SECRET,
  onRequest: handleBackendRequest,
  log,
});

registerCertificateEvents({
  electron,
  state,
  isolatedWindows,
  embeddedViews,
  log,
});

const linkSchemes = createLinkSchemes({
  app,
  desktopSettings,
  settingsFile: userData("link-handlers.json"),
  log,
});
const links = collectLinks(app, state, linkSchemes);
if (!folderProblem && !isOnlyInstance(app, state, links, linkSchemes)) {
  console.log("Another instance is already running, quitting...");
  app.quit();
  process.exit(0);
}

// Before anything opens its files, and only in the one running copy.
startOverIfAsked(userData(), log);

lockDownWebContents(app);

const appTray = createAppTray({
  electron,
  state,
  appRoot,
  desktopSettings,
  log,
});
const appLock = createAppLock({
  electron,
  state,
  file: userData(LOCK_FILE),
  dataDir: userData(),
  appRoot,
  desktopSettings,
  links,
  onTurned: appTray.updateMenu,
  onLocked: (locked) => {
    system?.onLock(locked);
    // The page turns the microphone of a remote desktop off.
    if (locked) sendToPage(state, "app-lock:locked", true);
  },
  log,
});
state.appLock = appLock;
appLock.watch();
const openMainWindow = createMainWindow({
  electron,
  state,
  appRoot,
  isDev,
  desktopSettings,
  requestHeaders: createRequestHeaders({
    state,
    loginCookies,
    launchSecret: LAUNCH_SECRET,
    userAgent: desktopUserAgent(app),
    isDev,
  }),
  embeddedViews,
  links,
  onHidden: appTray.showNoticeOnce,
  log,
});
// While locked it opens after the PIN, so no page loads behind the lock.
const createWindow = () => appLock.whenOpen(openMainWindow);
const features = createSystemFeatures({
  electron,
  state,
  desktopSettings,
  links,
  createWindow,
  icon: path.join(getUnpackedAppRoot(appRoot), "public", "icon.png"),
  log,
});
system = features;
const createMenu = createAppMenu({
  electron,
  state,
  desktopSettings,
  setMacIcon: appTray.setMacIcon,
  createWindow,
});

registerIpcHandlers({
  electron,
  // Only the app's own page, in the main window's top frame, may call main.
  ipc: createIpcGuard({
    ipcMain: electron.ipcMain,
    getMainWindow,
    getPopouts: () => state.popouts,
    isAppUrl: (url) => isOwnPageUrl(url, isDev),
    isLocked,
    args: IPC_ARGS,
    log,
  }),
  state,
  desktopSettings,
  settingsFile,
  embeddedViews,
  keptWebLogins,
  loginCookies,
  backend,
  tempFiles,
  secretClipboard,
  links,
  linkSchemes,
  appTray,
  localShells,
  appLock,
  system,
  getUpdater: () => updater,
  logFile,
  log,
});

async function startBackend() {
  if (isDev) {
    log("Skipping embedded backend, the dev runner owns it");
    // It relays what its backend asks of main.
    if (process.env.TERMIX_DEV_RUNNER === "true" && process.send) {
      process.on("message", (message) =>
        handleBackendRequest(message, process),
      );
    }
    return;
  }
  state.backendPort = await findBackendPort(log);
  // The window loads while the backend starts; the page waits for it.
  void backend.start().then((up) => log("Backend start result:", up));
}

/** Older versions served the page from file://, which kept its own storage. */
async function moveSavedSettings() {
  state.movingStorage = true;
  try {
    await migrateFileStorage({
      BrowserWindow,
      partition: SESSION_PARTITION,
      markerPath: userData("app-origin.json"),
      // Where Chromium keeps the localStorage of that partition.
      storageDir: userData(
        "Partitions",
        SESSION_PARTITION.replace("persist:", ""),
        "Local Storage",
        "leveldb",
      ),
      appBlankUrl: appProtocol.APP_BLANK_URL,
      fs,
      path,
      log,
    });
  } catch (error) {
    log("Could not move saved settings:", errorMessage(error));
  } finally {
    state.movingStorage = false;
  }
}

async function startApp() {
  if (folderProblem) throw new Error(folderProblem);
  log("=== App ready ===", {
    isDev,
    appRoot,
    platform: process.platform,
    arch: process.arch,
  });
  registerLinkScheme(app, log);
  if (process.platform === "win32") {
    app.setAppUserModelId("com.karmaa.termix");
  }
  createMenu();
  await clearCacheAfterUpdate({
    app,
    session: session.defaultSession,
    file: userData("client-cache-build.json"),
    log,
  });
  const pageSession = session.fromPartition(SESSION_PARTITION);
  loginCookies.load();
  await removeStoredLoginCookies([session.defaultSession, pageSession], log);

  await startBackend();
  if (!isDev) {
    appProtocol.serveApp(pageSession, path.join(appRoot, "dist"));
    await moveSavedSettings();
  }

  state.canOpenWindow = true;
  appLock.holdRequests(pageSession);
  // A start at login that goes to the tray asks for nothing yet.
  const hidden = features.loginStart.startsHidden(
    desktopSettings.getDesktopSettings().startInTray,
    process.argv,
  );
  appLock.start({ quiet: hidden });
  if (hidden) {
    appTray.create();
    appLock.whenOpen(() => openMainWindow({ hidden: !appLock.settings().on }), {
      quiet: true,
    });
  } else {
    createWindow();
    appTray.create();
  }
  features.start();
  updater = startAppUpdater({
    electron,
    state,
    desktopSettings,
    sigstoreCache: userData("sigstore-tuf"),
    log,
  });
  desktopSettings.removeOldSyncFiles();
  tempFiles.cleanupExpired();
  tempFiles.startCleanupTimer();
  log("=== Startup complete ===");
}

app
  .whenReady()
  .then(startApp)
  .catch((error) => {
    log("Startup failed:", error);
    if (BrowserWindow.getAllWindows().length > 0) return;
    electron.dialog.showErrorBox(
      "Termix could not start",
      folderProblem ??
        `${errorMessage(error)}\n\nThe log is in ${path.dirname(logFile)}`,
    );
    app.quit();
  });

app.on("window-all-closed", () => {
  if (state.movingStorage) return;
  const inTray = state.tray && !state.tray.isDestroyed();
  if (!inTray || desktopSettings.getDesktopSettings().closeToTray === false) {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else showMainWindow(state);
});

app.on("before-quit", () => {
  state.isQuitting = true;
});

app.on("will-quit", (event) => {
  features.quit();
  tempFiles.cleanupAll();
  void secretClipboard.clear();
  backend.holdQuit(event);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught Exception:", error);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});
