const {
  app,
  BrowserWindow,
  WebContentsView,
  utilityProcess,
  MessageChannelMain,
  shell,
  ipcMain,
  dialog,
  Menu,
  session,
  protocol,
  safeStorage,
  Tray,
  clipboard,
  nativeImage,
  Notification,
  screen,
} = require("electron");
const path = require("path");
const { getUnpackedAppRoot } = require("./backend-paths.cjs");
const { classifyBackendFailure } = require("./backend-failure.cjs");
const {
  killProcessTree,
  wrapUtilityProcess,
  stopBackendProcess,
} = require("./backend-process.cjs");
const fs = require("fs");
const http = require("http");
const net = require("net");
const tls = require("tls");
const zlib = require("zlib");
const crypto = require("crypto");
const {
  isLocalBackendUrl,
  isPluginDownloadUrl,
} = require("./local-backend.cjs");

// Proves a request to the local backend comes from this app, not another
// program on the machine. New every launch, never written to disk.
const LAUNCH_SECRET = crypto.randomBytes(32).toString("hex");
const { URL } = require("url");
const appProtocol = require("./app-protocol.cjs");
const { createIpcGuard } = require("./ipc-guard.cjs");
const { IPC_ARGS } = require("./ipc-args.cjs");
const {
  REVOCATIONS_URL,
  createReleaseVerifier,
  sigstoreBundleVerifier,
} = require("./update-verify.cjs");
const { migrateFileStorage } = require("./storage-migrate.cjs");
const { createPluginSandboxHost } = require("./plugin-sandbox.cjs");
const { checkRuntime } = require("./plugin-runtime.cjs");
const {
  shouldRelax,
  relaxFrameHeaders,
  allowLinkedPluginSockets,
} = require("./frame-headers.cjs");
const { openInEditor } = require("./open-in-editor.cjs");
const { readLogTail } = require("./log-tail.cjs");
const deepLink = require("./deep-link.cjs");
const pluginNodePin = require("./plugin-node.json");
const linkedServer = require("./linked-server.cjs");
const {
  parseResolvedProxy,
  validateProxyTargetUrl,
} = require("./proxy-resolver.cjs");
const desktopSettings = require("./desktop-settings.cjs");
const { hardwareAccelerationOff, watchGpuCrashes } = require("./gpu.cjs");
const autoUpdates = require("./auto-updater.cjs");
const { windowsLinuxMenuTemplate } = require("./keyboard-shortcuts.cjs");
const { quitApp, closeAction, showTrayNotice } = require("./app-quit.cjs");
const {
  restorePlace,
  placeOf,
  MIN_WIDTH,
  MIN_HEIGHT,
} = require("./window-place.cjs");
const { selectLinuxPasswordStore } = require("./linux-password-store.cjs");
const { forcedScaleFactor } = require("./linux-scale.cjs");
const { createTempFileManager } = require("./temp-files.cjs");
// Saved by the file manager after the user picks an editor in a file dialog.
const EXTERNAL_EDITOR_SETTING = "fileManager.externalEditorPath";

// The height of the title bar the app draws itself. The renderer uses the
// same number, so the bar and the window controls always line up.
const TITLE_BAR_HEIGHT = 28;
const {
  isExternalLoginUrl,
  isCallbackPort,
  waitForExternalLogin,
} = require("./external-login.cjs");
const { signInThroughProxy } = require("./proxy-login.cjs");

// The main process's Node.js networking (the global `fetch`) only
// trusts Node's bundled Mozilla CA list by default, not the OS/system trust
// store. Chromium (the renderer, i.e. the web app and the login iframe) uses
// the OS trust store instead, so a certificate that's valid in-browser --
// e.g. one issued by a reverse proxy's internal/corporate CA, or a system
// CA installed via Keychain/certmgr -- can still fail main-process requests
// with UNABLE_TO_VERIFY_LEAF_SIGNATURE. Merge the system store in so remote
// sync and the connection health check see the same trust as the browser.
try {
  if (typeof tls.setDefaultCACertificates === "function") {
    tls.setDefaultCACertificates([
      ...tls.getCACertificates("default"),
      ...tls.getCACertificates("system"),
    ]);
  }
} catch (error) {
  console.error("Failed to merge system CA certificates:", error);
}

// Portable mode: if a `.portable` marker exists next to the executable,
// store all data in a `data` folder beside the exe instead of %APPDATA%.
(function setupPortableDataDir() {
  const exeDir = path.dirname(process.execPath);
  const markerPath = path.join(exeDir, ".portable");
  const envOverride = process.env.TERMIX_DATA_DIR;

  let portableDataDir = null;
  if (envOverride) {
    portableDataDir = envOverride;
  } else if (app.isPackaged && fs.existsSync(markerPath)) {
    portableDataDir = path.join(exeDir, "data");
  }

  if (portableDataDir) {
    try {
      if (!fs.existsSync(portableDataDir)) {
        fs.mkdirSync(portableDataDir, { recursive: true });
      }
      app.setPath("userData", portableDataDir);
    } catch {
      // Fall back to default userData if we can't create the directory.
    }
  }
})();

const logFile = path.join(app.getPath("userData"), "termix-main.log");
const electronAuthCookiesPath = path.join(
  app.getPath("userData"),
  "electron-auth-cookies.json",
);
const electronAuthCookies = new Map();

function logToFile(...args) {
  const timestamp = new Date().toISOString();
  const msg = args
    .map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a)))
    .join(" ");
  const line = `[${timestamp}] ${msg}\n`;
  try {
    fs.appendFileSync(logFile, line);
  } catch {
    // ignore
  }
  console.log(...args);
}

function getCookieOrigin(url) {
  try {
    const parsedUrl = new URL(url);
    const protocol =
      parsedUrl.protocol === "ws:"
        ? "http:"
        : parsedUrl.protocol === "wss:"
          ? "https:"
          : parsedUrl.protocol;
    return `${protocol}//${parsedUrl.host}`;
  } catch {
    return null;
  }
}

function parseCookieTarget(url) {
  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === "ws:") {
      parsedUrl.protocol = "http:";
    } else if (parsedUrl.protocol === "wss:") {
      parsedUrl.protocol = "https:";
    }
    return parsedUrl;
  } catch {
    return null;
  }
}

function getElectronAuthCookieKey(name, origin) {
  return origin ? `${origin}|${name}` : null;
}

function getSafeStorageAvailable() {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function encodeElectronAuthCookieValue(value) {
  return {
    encrypted: true,
    value: safeStorage.encryptString(value).toString("base64"),
  };
}

function decodeElectronAuthCookieValue(record) {
  if (!record.encrypted || !getSafeStorageAvailable()) {
    return null;
  }

  try {
    return safeStorage.decryptString(Buffer.from(record.value, "base64"));
  } catch (error) {
    logToFile(
      "Failed to decrypt persisted Electron auth cookie:",
      error.message,
    );
    return null;
  }
}

function isElectronAuthCookieExpired(cookie) {
  return Number.isFinite(cookie.expiresAt) && cookie.expiresAt <= Date.now();
}

function saveElectronAuthCookiesToDisk() {
  try {
    if (!getSafeStorageAvailable()) {
      if (fs.existsSync(electronAuthCookiesPath)) {
        fs.rmSync(electronAuthCookiesPath, { force: true });
      }
      return;
    }

    const records = [];

    for (const [key, cookie] of electronAuthCookies.entries()) {
      if (isElectronAuthCookieExpired(cookie)) {
        electronAuthCookies.delete(key);
        continue;
      }

      records.push({
        key,
        name: cookie.name,
        origin: cookie.origin,
        path: cookie.path,
        expiresAt: cookie.expiresAt,
        ...encodeElectronAuthCookieValue(cookie.value),
      });
    }

    fs.writeFileSync(
      electronAuthCookiesPath,
      JSON.stringify({ version: 1, records }, null, 2),
    );
  } catch (error) {
    logToFile("Failed to persist Electron auth cookies:", error.message);
  }
}

function loadElectronAuthCookiesFromDisk() {
  electronAuthCookies.clear();

  try {
    if (!getSafeStorageAvailable()) {
      if (fs.existsSync(electronAuthCookiesPath)) {
        fs.rmSync(electronAuthCookiesPath, { force: true });
      }
      return;
    }

    if (!fs.existsSync(electronAuthCookiesPath)) {
      return;
    }

    const data = JSON.parse(fs.readFileSync(electronAuthCookiesPath, "utf8"));
    const records = Array.isArray(data.records) ? data.records : [];

    for (const record of records) {
      if (
        !record ||
        typeof record.key !== "string" ||
        typeof record.name !== "string" ||
        typeof record.origin !== "string"
      ) {
        continue;
      }

      const value = decodeElectronAuthCookieValue(record);
      if (!value) {
        continue;
      }

      const cookie = {
        name: record.name,
        value,
        origin: record.origin,
        path: typeof record.path === "string" ? record.path : "/",
        expiresAt: Number.isFinite(record.expiresAt) ? record.expiresAt : null,
      };

      if (!isElectronAuthCookieExpired(cookie)) {
        electronAuthCookies.set(record.key, cookie);
      }
    }

    saveElectronAuthCookiesToDisk();
  } catch (error) {
    logToFile("Failed to load persisted Electron auth cookies:", error.message);
  }
}

function clearPersistedElectronAuthCookies() {
  electronAuthCookies.clear();
  try {
    if (fs.existsSync(electronAuthCookiesPath)) {
      fs.rmSync(electronAuthCookiesPath, { force: true });
    }
  } catch (error) {
    logToFile(
      "Failed to clear persisted Electron auth cookies:",
      error.message,
    );
  }
}

function parseSetCookieHeader(header) {
  const [cookiePair, ...attributes] = String(header || "").split(";");
  const separatorIndex = cookiePair.indexOf("=");
  if (separatorIndex <= 0) return null;

  const parsed = {
    name: cookiePair.slice(0, separatorIndex).trim(),
    value: cookiePair.slice(separatorIndex + 1).trim(),
    path: "/",
    maxAge: null,
    expires: null,
  };

  for (const attribute of attributes) {
    const [rawName, ...rawValueParts] = attribute.trim().split("=");
    const attrName = rawName.toLowerCase();
    const attrValue = rawValueParts.join("=");

    if (attrName === "path" && attrValue) {
      parsed.path = attrValue;
    } else if (attrName === "max-age" && attrValue) {
      const maxAge = Number(attrValue);
      parsed.maxAge = Number.isFinite(maxAge) ? maxAge : null;
    } else if (attrName === "expires" && attrValue) {
      const expires = Date.parse(attrValue);
      parsed.expires = Number.isFinite(expires) ? expires : null;
    }
  }

  return parsed;
}

function rememberElectronAuthCookieFromHeader(url, header) {
  const origin = getCookieOrigin(url);
  if (!origin) return;

  const parsed = parseSetCookieHeader(header);
  // Over HTTPS the server names it __Host-jwt; it reads either name.
  const cookie =
    parsed && parsed.name === "__Host-jwt"
      ? { ...parsed, name: "jwt" }
      : parsed;
  if (!cookie || cookie.name !== "jwt") return;

  const key = getElectronAuthCookieKey(cookie.name, origin);
  if (!key) return;

  const expired =
    cookie.maxAge === 0 ||
    (cookie.expires !== null && cookie.expires <= Date.now());

  if (expired || !cookie.value) {
    electronAuthCookies.delete(key);
    saveElectronAuthCookiesToDisk();
    return;
  }

  const expiresAt =
    cookie.maxAge !== null ? Date.now() + cookie.maxAge * 1000 : cookie.expires;

  electronAuthCookies.set(key, {
    name: cookie.name,
    value: cookie.value,
    origin,
    path: cookie.path,
    expiresAt,
  });
  saveElectronAuthCookiesToDisk();
}

function getRememberedElectronAuthCookie(name, targetUrl) {
  const target = parseCookieTarget(targetUrl);
  if (!target) return null;

  const exactKey = getElectronAuthCookieKey(name, target.origin);
  const exactCookie = exactKey ? electronAuthCookies.get(exactKey) : null;
  if (exactCookie && !isElectronAuthCookieExpired(exactCookie)) {
    return exactCookie;
  }

  if (target.protocol !== "https:") {
    return null;
  }

  const httpOrigin = `http://${target.host}`;
  const httpKey = getElectronAuthCookieKey(name, httpOrigin);
  const httpCookie = httpKey ? electronAuthCookies.get(httpKey) : null;
  return httpCookie && !isElectronAuthCookieExpired(httpCookie)
    ? httpCookie
    : null;
}

function getHeaderName(headers, name) {
  const lowerName = name.toLowerCase();
  return Object.keys(headers || {}).find(
    (key) => key.toLowerCase() === lowerName,
  );
}

function setCookieHeaderValue(requestHeaders, name, value) {
  const headerName = getHeaderName(requestHeaders, "Cookie") || "Cookie";
  const existing = requestHeaders[headerName];
  const existingValue = Array.isArray(existing)
    ? existing.join("; ")
    : existing;
  const nextCookie = `${name}=${value}`;
  const otherCookies = String(existingValue || "")
    .split(";")
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie && !cookie.startsWith(`${name}=`));

  requestHeaders[headerName] =
    otherCookies.length > 0
      ? `${otherCookies.join("; ")}; ${nextCookie}`
      : nextCookie;
}

function parseSemver(version) {
  const match = String(version || "").match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;

  return [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
}

function compareSemver(a, b) {
  const parsedA = parseSemver(a);
  const parsedB = parseSemver(b);
  if (!parsedA || !parsedB) return null;

  for (let i = 0; i < 3; i += 1) {
    if (parsedA[i] > parsedB[i]) return 1;
    if (parsedA[i] < parsedB[i]) return -1;
  }

  return 0;
}

const INSECURE_MODE_VALUES = new Set(["true", "1", "yes"]);

function isInsecureModeEnabled() {
  return INSECURE_MODE_VALUES.has(
    String(process.env.ENABLE_INSECURE_MODE || "")
      .trim()
      .toLowerCase(),
  );
}

function isPrivateNetworkHost(hostname) {
  const normalized = String(hostname || "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1"
  ) {
    return true;
  }

  const ipv4Match = normalized.match(
    /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/,
  );
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }

  if (
    normalized.includes(":") &&
    (normalized.startsWith("fc") || normalized.startsWith("fd"))
  ) {
    return true;
  }

  return false;
}

function isInvalidCertificateAllowedForUrl(url) {
  if (isInsecureModeEnabled()) return true;

  try {
    const { hostname } = new URL(url);
    if (isPrivateNetworkHost(hostname)) return true;
  } catch {
    // fall through
  }

  // Otherwise only the server this desktop is linked to, when its link
  // allows a self-signed certificate.
  const linked = linkedServer.getLinkedServer();
  if (!linked?.allowInvalidCertificate) return false;
  return linkedServer.isLinkedOrigin(url);
}

function getTlsVerificationOptions(url) {
  return {
    rejectUnauthorized: !isInvalidCertificateAllowedForUrl(url),
    ...linkedServer.clientCertOptionsFor(url),
  };
}

if (process.platform === "linux") {
  app.commandLine.appendSwitch("--ozone-platform-hint=auto");

  app.commandLine.appendSwitch("--enable-features=VaapiVideoDecoder");

  const scaleFactor = forcedScaleFactor(process.env);
  if (scaleFactor) {
    app.commandLine.appendSwitch("--force-device-scale-factor", scaleFactor);
  }

  const passwordStore = selectLinuxPasswordStore(app.commandLine, process.env);
  if (passwordStore) {
    logToFile(
      `[safeStorage] Selected the ${passwordStore} password store for this desktop.`,
    );
  }
}

if (
  hardwareAccelerationOff(process.env, desktopSettings.getDesktopSettings())
) {
  app.disableHardwareAcceleration();
} else {
  watchGpuCrashes(app, {
    save: (settings) => desktopSettings.saveDesktopSettings(settings),
    log: logToFile,
  });
}

if (isInsecureModeEnabled()) {
  logToFile(
    "[security] ENABLE_INSECURE_MODE is enabled; TLS certificate validation is disabled.",
  );
  app.commandLine.appendSwitch("--ignore-certificate-errors");
  app.commandLine.appendSwitch("--ignore-ssl-errors");
  app.commandLine.appendSwitch("--ignore-certificate-errors-spki-list");
}
app.commandLine.appendSwitch("--enable-features=NetworkService");

// Before ready: the UI is served from app://termix, not file://.
appProtocol.registerAppScheme(protocol);

let mainWindow = null;
// Startup opens the main window once the backend is up and the page is
// served. A window asked for before that (Dock icon, Window menu) would load
// nothing and stay blank, left over beside startup's own window.
let canOpenWindow = false;
// Hidden windows open and close while saved settings move over, which must
// not count as the user closing the app.
let movingStorage = false;
const { createIsolatedWindows } = require("./isolated-window.cjs");
const { createEmbeddedViews } = require("./embedded-view.cjs");
const isolatedWindows = createIsolatedWindows({
  BrowserWindow,
  session,
  getMainWindow: () => mainWindow,
});

const { createKeptWebLogins } = require("./kept-web-logins.cjs");
const keptWebLogins = createKeptWebLogins({
  fs,
  path,
  dir: app.getPath("userData"),
  safeStorage,
  session,
  log: logToFile,
});
const embeddedViews = createEmbeddedViews({
  WebContentsView,
  session,
  getMainWindow: () => mainWindow,
  keptLogins: {
    enabled: () =>
      desktopSettings.getDesktopSettings().keepWebLogins === true &&
      keptWebLogins.available(),
    secret: keptWebLogins.secret,
    remember: keptWebLogins.remember,
    clear: keptWebLogins.clear,
  },
  onLogin: (id) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("embedded-view-login", id);
    }
  },
  log: logToFile,
});

// Main has no translations, so like the certificate prompt this is English.
function warnKeptLoginsNotCleared(result, turnedOff) {
  if (!result || (result.cleared && result.saved)) return;
  let settingSaved = true;
  if (turnedOff) {
    try {
      desktopSettings.saveDesktopSettings({ keepWebLogins: false });
    } catch (error) {
      settingSaved = false;
      logToFile("[web-logins] could not turn the setting off:", String(error));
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
  if (mainWindow && !mainWindow.isDestroyed()) {
    void dialog.showMessageBox(mainWindow, {
      type: "warning",
      message: "Saved web page logins were not cleared",
      detail: lines.join(" "),
    });
  }
}

// Only the app's own page, in the main window's top frame, may call main.
const DEV_APP_ORIGIN = "http://localhost:5173";
function isOwnPageUrl(url) {
  if (isDev) {
    try {
      return new URL(url).origin === DEV_APP_ORIGIN;
    } catch {
      return false;
    }
  }
  return appProtocol.isAppUrl(url);
}
const ipc = createIpcGuard({
  ipcMain,
  getMainWindow: () => mainWindow,
  isAppUrl: isOwnPageUrl,
  args: IPC_ARGS,
  log: logToFile,
});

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

// Requests from the embedded backend over the fork IPC channel (the other
// direction from the "shutdown" message main already sends it). A plugin's
// ctx.desktop.openIsolatedWindow is the one caller today.
const BACKEND_REQUEST_HANDLERS = {
  "open-isolated-window": (payload) => isolatedWindows.open(payload),
  // A plugin's backend lets its frames show one page (ctx.desktop.grantView).
  "web-view-grant": (payload) => embeddedViews.addGrant(payload),
  // Plugins open OS clients themselves now (desktop:local), so none is wired here.
  "launch-external-client": (payload) => ({
    success: false,
    error: `No external client for ${payload?.protocol ?? "this protocol"}`,
  }),
  // Generic shell actions for a plugin's desktop:local file work.
  "shell-trash-item": async (payload) => {
    await shell.trashItem(localPath(payload));
    return { success: true };
  },
  "shell-show-item": (payload) => {
    shell.showItemInFolder(localPath(payload));
    return { success: true };
  },
  "shell-open-path": async (payload) => {
    const error = await shell.openPath(localPath(payload));
    return error ? { success: false, error } : { success: true };
  },
  // The editor is only ever the one picked in a file dialog (set-setting).
  "shell-open-editor": (payload) =>
    openInEditor(localPath(payload), {
      editorPath: () => {
        const value = readSetting(EXTERNAL_EDITOR_SETTING);
        return typeof value === "string" && value ? value : null;
      },
      openPath: (target) => shell.openPath(target),
    }),
  "sync-proxy-config": (payload) => {
    if (payload !== null && typeof payload !== "object") {
      throw new Error("Bad link config");
    }
    linkedServer.setLinkedServer(payload);
    return { success: true };
  },
  // Resolves the OS/Chromium proxy (WinINET, macOS System Configuration,
  // --proxy-server) for outbound requests made by the embedded Node backend.
  "resolve-proxy": async (payload) => {
    const targetUrl = validateProxyTargetUrl(payload?.url);
    const pac = await session.defaultSession.resolveProxy(targetUrl);
    return parseResolvedProxy(pac);
  },
};

// A plain absolute path on this machine, never a URL or a relative path.
function localPath(payload) {
  const value = payload?.path;
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 4096 ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    /^[a-z][a-z0-9+.-]+:\/\//i.test(value)
  ) {
    throw new Error("Bad path");
  }
  return path.normalize(value);
}

function isDevRunner() {
  return (
    process.env.TERMIX_DEV_RUNNER === "true" &&
    typeof process.send === "function"
  );
}

async function handleBackendRequest(msg) {
  if (!msg || msg.type !== "backend-request") return;
  const { id, channel, payload } = msg;
  const handler = BACKEND_REQUEST_HANDLERS[channel];
  // Under npm run dev:electron the runner owns the backend and relays these messages.
  const target =
    backendProcess && !backendProcess.killed
      ? backendProcess
      : isDevRunner()
        ? process
        : null;
  const reply = (response) => {
    if (!target) return;
    try {
      target.send({ type: "backend-response", id, ...response });
    } catch (error) {
      logToFile("Failed to reply to backend request:", error.message);
    }
  };
  if (!handler) {
    reply({ ok: false, error: `Unknown backend request channel: ${channel}` });
    return;
  }
  try {
    const result = await handler(payload);
    reply({ ok: true, result });
  } catch (error) {
    reply({ ok: false, error: error.message || String(error) });
  }
}

let backendProcess = null;
// Starts the embedded backend's plugin processes (see plugin-sandbox.cjs).
let pluginSandbox = null;
let backendStartFailed = false;
// Why the embedded backend died, once it has. Null while it is healthy
// or still starting. The renderer polls this to tell "still booting"
// (keep waiting) apart from "never coming back" (show the reason).
let backendFailure = null;
// The window opens before the backend has found its plugins; the renderer
// keeps its loading screen up until this is set.
let backendPluginsListed = false;
// Set while we are deliberately tearing the backend down on quit, so a
// SIGKILL we sent ourselves is not reported to the user as a crash.
let backendStopRequested = false;
// Tail of the embedded backend's stderr, kept only so a failed start can be
// classified after the fact.
const BACKEND_STDERR_TAIL_LIMIT = 8192;
let backendStderrTail = "";
// Both streams, for the lines the failure screen shows.
let backendOutputTail = "";
let tray = null;
let isQuitting = false;
const tempFileManager = createTempFileManager({
  getTempRoot: () => path.join(app.getPath("temp"), "termix"),
  log: logToFile,
});
// Paths the user picked in an open dialog this session. Only these may be
// saved as the external editor, so the renderer cannot name an executable.
const dialogChosenPaths = new Set();

const isDev = process.env.NODE_ENV === "development" || !app.isPackaged;
const appRoot = isDev ? process.cwd() : path.join(__dirname, "..");
const windowsAppUserModelId = "com.karmaa.termix";
const electronCacheBuildPath = path.join(
  app.getPath("userData"),
  "client-cache-build.json",
);
const termixSessionPartition = "persist:termix";

function dragIcon() {
  // Windows cancels a drag with an empty icon
  const buf = Buffer.alloc(16 * 16 * 4, 0x99);
  return nativeImage.createFromBitmap(buf, { width: 16, height: 16 });
}

// Mutual TLS for the linked server: Chromium asks which certificate from the
// OS store to present. Other origins keep Chromium's default (none).
const chosenClientCerts = new Map();

app.on(
  "select-client-certificate",
  async (event, _webContents, url, list, callback) => {
    if (!linkedServer.isLinkedOrigin(url) || !list.length) return;
    event.preventDefault();
    const origin = new URL(url).origin;
    const remembered = list.find(
      (cert) => cert.fingerprint === chosenClientCerts.get(origin),
    );
    let chosen = remembered || (list.length === 1 ? list[0] : null);
    if (!chosen) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: "question",
        title: "Client certificate",
        message: "Choose the certificate for this server",
        detail: origin,
        buttons: [
          ...list.slice(0, 8).map((cert) => cert.subjectName),
          "Cancel",
        ],
        cancelId: Math.min(list.length, 8),
      });
      chosen = list[response] || null;
    }
    if (chosen) chosenClientCerts.set(origin, chosen.fingerprint);
    callback(chosen || undefined);
  },
);

app.on(
  "certificate-error",
  (event, _webContents, url, error, certificate, callback) => {
    if (
      isolatedWindows.handleCertificateError(
        event,
        _webContents,
        url,
        callback,
        certificate,
      )
    )
      return;
    if (
      embeddedViews.handleCertificateError(
        event,
        _webContents,
        url,
        callback,
        certificate,
      )
    )
      return;
    if (isInvalidCertificateAllowedForUrl(url)) {
      event.preventDefault();
      logToFile("Allowed invalid certificate for configured server", {
        url,
        error,
        issuer: certificate?.issuerName,
        subject: certificate?.subjectName,
      });
      callback(true);
      return;
    }

    callback(false);
  },
);

// A reverse proxy in front of the linked server may ask for basic auth; the
// link's saved username and password answer it. Anything else gets the
// default behaviour.
app.on("login", (event, _webContents, details, authInfo, callback) => {
  if (embeddedViews.handleLogin(event, _webContents, authInfo, callback))
    return;
  const credentials = linkedServer.answerLogin(authInfo, details?.url);
  if (!credentials) return;
  event.preventDefault();
  callback(credentials.username, credentials.password || "");
});

function getElectronBuildTimestamp() {
  try {
    const buildInfo = require("./build-info.cjs");
    if (Number.isInteger(buildInfo.buildTimestamp)) {
      return buildInfo.buildTimestamp;
    }
  } catch {
    // Development runs may not have generated build metadata yet.
  }

  return 0;
}

async function clearElectronClientCacheIfBuildChanged() {
  const buildTimestamp = getElectronBuildTimestamp();
  let cacheTimestamp = 0;

  try {
    if (fs.existsSync(electronCacheBuildPath)) {
      const data = JSON.parse(fs.readFileSync(electronCacheBuildPath, "utf8"));
      cacheTimestamp = Number.isInteger(data.buildTimestamp)
        ? data.buildTimestamp
        : 0;
    }
  } catch (error) {
    logToFile(
      "Failed to read Electron client cache build info:",
      error.message,
    );
  }

  if (cacheTimestamp === buildTimestamp) {
    return;
  }

  const clearStep = async (label, action) => {
    try {
      await action();
    } catch (error) {
      logToFile(`Failed to clear Electron ${label}:`, error.message);
    }
  };

  try {
    const defaultSession = session.defaultSession;
    await clearStep("HTTP cache", () => defaultSession.clearCache());
    await clearStep("code cache", () =>
      defaultSession.clearCodeCaches({ urls: [] }),
    );
    await clearStep("auth cache", () => defaultSession.clearAuthCache());
    await clearStep("storage data", () =>
      defaultSession.clearStorageData({
        storages: [
          "appcache",
          "cookies",
          "filesystem",
          "shadercache",
          "websql",
          "serviceworkers",
          "cachestorage",
        ],
      }),
    );

    fs.writeFileSync(
      electronCacheBuildPath,
      JSON.stringify(
        {
          buildTimestamp,
          appVersion: app.getVersion(),
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );

    logToFile("Electron client cache cleared for build change", {
      from: cacheTimestamp,
      to: buildTimestamp,
      appVersion: app.getVersion(),
    });
  } catch (error) {
    logToFile("Failed to clear Electron client cache:", error.message);
  }
}

function getCookieRemovalUrl(cookie) {
  const scheme = cookie.secure ? "https" : "http";
  const domain = cookie.domain?.startsWith(".")
    ? cookie.domain.slice(1)
    : cookie.domain || "localhost";
  return `${scheme}://${domain}${cookie.path || "/"}`;
}

async function clearElectronJwtCookiesAtStartup() {
  loadElectronAuthCookiesFromDisk();

  const targetSessions = new Set([
    session.defaultSession,
    session.fromPartition(termixSessionPartition),
  ]);

  for (const targetSession of targetSessions) {
    try {
      const cookies = [
        ...(await targetSession.cookies.get({ name: "jwt" })),
        ...(await targetSession.cookies.get({ name: "__Host-jwt" })),
      ];
      await Promise.all(
        cookies.map((cookie) =>
          targetSession.cookies.remove(
            getCookieRemovalUrl(cookie),
            cookie.name,
          ),
        ),
      );

      if (cookies.length > 0) {
        logToFile("Cleared Electron JWT cookies from cookie store", {
          count: cookies.length,
        });
      }
    } catch (error) {
      logToFile("Failed to clear Electron JWT cookies:", error.message);
    }
  }
}

function getBackendPaths() {
  if (isDev) {
    const backendDir = path.join(appRoot, "dist", "backend", "backend");
    return {
      entryPath: path.join(backendDir, "starter.js"),
      backendCwd: backendDir,
    };
  }
  // The backend process does not read from the asar, use the unpacked path.
  // On macOS multi-arch builds (mergeASARs: false), electron-builder names the ASAR
  // app-arm64.asar / app-x64.asar instead of app.asar, so match all variants.
  const unpackedRoot = getUnpackedAppRoot(appRoot);
  const backendDir = path.join(unpackedRoot, "dist", "backend", "backend");
  return {
    entryPath: path.join(backendDir, "starter.js"),
    backendCwd: backendDir,
  };
}

function getBackendDataDir() {
  const userDataPath = app.getPath("userData");
  const dataDir = path.join(userDataPath, "server-data");
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return dataDir;
}

function getBackendPidFilePath() {
  return path.join(app.getPath("userData"), "backend.pid");
}

// If the app was previously killed abnormally (crash, force-quit, Task
// Manager) rather than through the normal quit flow, will-quit never fires
// and stopBackendServer() never runs -- the forked backend child is a
// genuinely separate OS process on Windows/mac/Linux, so it keeps running
// and holding the port the backend binds (30001). Every subsequent
// launch's own backend then fails outright
// with EADDRINUSE and the app is stuck until something manually kills the
// orphan. Reap any such leftover process, identified by PID file, before
// spawning a new one.
function reapOrphanedBackendProcess() {
  const pidFilePath = getBackendPidFilePath();
  let recordedPid;
  try {
    recordedPid = parseInt(fs.readFileSync(pidFilePath, "utf8").trim(), 10);
  } catch {
    return;
  }
  if (!Number.isInteger(recordedPid) || recordedPid <= 0) return;

  try {
    // Signal 0 does not kill the process -- it only checks whether a
    // process with this PID exists and is signalable, throwing ESRCH if
    // not. This avoids killing an unrelated process that happens to have
    // reused the same PID since the last run.
    process.kill(recordedPid, 0);
  } catch {
    // No live process at that PID; nothing to reap.
    try {
      fs.unlinkSync(pidFilePath);
    } catch {
      // already absent
    }
    return;
  }

  logToFile(
    `Found orphaned backend process from a previous session (pid ${recordedPid}), terminating it before starting a new one`,
  );
  killProcessTree(recordedPid);
  try {
    fs.unlinkSync(pidFilePath);
  } catch {
    // already absent
  }
}

const DEFAULT_BACKEND_PORT = 30001;
let backendPort = DEFAULT_BACKEND_PORT;

function canListenOn(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(null));
    probe.listen(port, "127.0.0.1", () => {
      const { port: bound } = probe.address();
      probe.close(() => resolve(bound));
    });
  });
}

// 30001 when it is free, otherwise any free port. Only the desktop app talks
// to this backend, so the number itself does not matter.
async function findBackendPort() {
  const preferred = await canListenOn(DEFAULT_BACKEND_PORT);
  if (preferred) return preferred;
  const fallback = await canListenOn(0);
  if (fallback) {
    logToFile(
      `Port ${DEFAULT_BACKEND_PORT} is in use, starting the backend on ${fallback}`,
    );
    return fallback;
  }
  return DEFAULT_BACKEND_PORT;
}

function startBackendServer() {
  reapOrphanedBackendProcess();
  backendFailure = null;
  backendPluginsListed = false;
  backendStopRequested = false;
  backendStderrTail = "";
  backendOutputTail = "";
  return new Promise((resolve) => {
    const { entryPath, backendCwd } = getBackendPaths();

    logToFile("isDev:", isDev, "appRoot:", appRoot);
    logToFile("app.isPackaged:", app.isPackaged);
    logToFile("process.env.NODE_ENV:", process.env.NODE_ENV);

    if (!fs.existsSync(entryPath)) {
      logToFile("Backend entry not found:", entryPath);
      backendFailure = { reason: "crashed", port: null };
      resolve(false);
      return;
    }

    const dataDir = getBackendDataDir();
    logToFile("Starting embedded backend server...");
    logToFile("Backend entry:", entryPath);
    logToFile("Data directory:", dataDir);
    logToFile("Backend cwd:", backendCwd);

    logToFile("Checking paths...");
    logToFile("  entryPath exists:", fs.existsSync(entryPath));
    logToFile("  dataDir exists:", fs.existsSync(dataDir));
    logToFile("  backendCwd exists:", fs.existsSync(backendCwd));

    const getRuntime = () =>
      checkRuntime({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        appRoot,
        appBundle:
          process.platform === "darwin" && app.isPackaged
            ? path.resolve(process.execPath, "..", "..", "..")
            : null,
      });
    const needsSqliteConversion =
      ["db.sqlite.encrypted", "db.sqlite"].some((name) =>
        fs.existsSync(path.join(dataDir, name)),
      ) && !fs.existsSync(path.join(dataDir, "db.sqlite.pages"));

    // A utility process runs Node without the runAsNode fuse, so that fuse
    // stays off and the app binary can never be used as a plain node.
    backendProcess = wrapUtilityProcess(
      utilityProcess.fork(entryPath, [], {
        cwd:
          fs.existsSync(backendCwd) && fs.statSync(backendCwd).isDirectory()
            ? backendCwd
            : dataDir,
        env: {
          ...process.env,
          DATA_DIR: dataDir,
          NODE_ENV: "production",
          ELECTRON_EMBEDDED: "true",
          TERMIX_CONVERSION_NODE: needsSqliteConversion
            ? (getRuntime().node ?? "")
            : "",
          TERMIX_DESKTOP_LAUNCH_SECRET: LAUNCH_SECRET,
          PORT: String(backendPort),
          EMBEDDED_BACKEND_PORT: String(backendPort),
          ELECTRON_USER_DATA: app.getPath("userData"),
          VERSION: app.getVersion(),
          // Plugin processes run on the app's pinned Node, not Electron's.
          TERMIX_PLUGIN_NODE_MAJOR: String(
            Number(pluginNodePin.version.split(".")[0]),
          ),
        },
        stdio: "pipe",
        serviceName: "Termix backend",
        // A plugin process must not be able to open the backend's inspector.
        execArgv: ["--disable-sigusr1"],
      }),
    );

    pluginSandbox?.stopAll();
    pluginSandbox = createPluginSandboxHost({
      MessageChannelMain,
      backendDir: path.dirname(entryPath),
      dataRoot: dataDir,
      mas: process.mas === true,
      getRuntime,
      log: logToFile,
    });

    const spawned = backendProcess;
    spawned.once("spawn", () => {
      logToFile("Backend process spawned, pid:", spawned.pid);
      try {
        fs.writeFileSync(getBackendPidFilePath(), String(spawned.pid));
      } catch {
        // Non-fatal: only means a future crash won't self-heal via reap.
      }
    });

    let resolved = false;
    const readyTimeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        logToFile("Backend ready timeout (15s), proceeding anyway...");
        resolve(true);
      }
    }, 15000);

    backendProcess.stdout.on("data", (data) => {
      backendOutputTail = (backendOutputTail + data.toString()).slice(
        -BACKEND_STDERR_TAIL_LIMIT,
      );
      const msg = data.toString().trim();
      logToFile("[backend]", msg);
      if (!resolved && msg.includes("started successfully")) {
        resolved = true;
        clearTimeout(readyTimeout);
        logToFile("Backend ready signal received");
        resolve(true);
      }
    });

    // The reason for a failed start is only ever visible in what the child
    // wrote to stderr before dying, so keep a bounded tail of it. Bounded
    // because a backend that stays up for days can otherwise log without
    // limit into a buffer nothing ever drains.
    backendProcess.stderr.on("data", (data) => {
      const chunk = data.toString();
      backendStderrTail = (backendStderrTail + chunk).slice(
        -BACKEND_STDERR_TAIL_LIMIT,
      );
      backendOutputTail = (backendOutputTail + chunk).slice(
        -BACKEND_STDERR_TAIL_LIMIT,
      );
      logToFile("[backend:stderr]", chunk.trim());
    });

    backendProcess.on("message", (msg) => {
      if (pluginSandbox?.handle(msg, spawned)) return;
      if (msg?.type === "plugins-listed") {
        backendPluginsListed = true;
        logToFile("Backend listed its plugins");
        return;
      }
      if (!resolved && msg?.type === "backend-ready") {
        resolved = true;
        clearTimeout(readyTimeout);
        logToFile("Backend ready signal received via IPC");
        resolve(true);
      }
      void handleBackendRequest(msg);
    });

    backendProcess.on("exit", (code, signal) => {
      logToFile(`Backend process exited with code ${code}, signal ${signal}`);
      pluginSandbox?.stopAll();
      if (!resolved && code !== 0) {
        backendStartFailed = true;
      }
      // Classified whether or not the ready promise already settled: the
      // 15s ready timeout resolves optimistically, so a backend that dies
      // at second 20 still has to be reported rather than silently dropped.
      // backendStopRequested is the only evidence that an exit was asked
      // for, so it is the sole guard here -- past it, every exit means the
      // backend is gone and the renderer must stop waiting for it.
      if (!backendStopRequested) {
        backendFailure = classifyBackendFailure(
          backendStderrTail,
          backendOutputTail,
        );
        logToFile("Backend failure classified as:", backendFailure.reason);
      }
      backendProcess = null;
      clearBackendPidFile();
      if (!resolved) {
        resolved = true;
        clearTimeout(readyTimeout);
        resolve(false);
      }
    });

    // A utility process reports a fatal V8 error here, not an Error.
    backendProcess.on("error", (err) => {
      logToFile(
        "Failed to start backend process:",
        err?.message || err?.type || String(err),
      );
      backendFailure = { reason: "crashed", port: null };
      backendProcess = null;
      if (!resolved) {
        resolved = true;
        clearTimeout(readyTimeout);
        resolve(false);
      }
    });
  });
}

function clearBackendPidFile() {
  try {
    fs.unlinkSync(getBackendPidFilePath());
  } catch {
    // already absent
  }
}

let backendStopping = null;

// Resolves once the backend and everything it started are gone.
function stopBackendServer() {
  if (backendStopping) return backendStopping;
  const child = backendProcess;
  if (!child) return Promise.resolve();

  logToFile("Stopping embedded backend server...");
  backendStopRequested = true;
  backendStopping = stopBackendProcess(child, { log: logToFile }).then(
    (how) => {
      logToFile(`Embedded backend stopped (${how})`);
      if (backendProcess === child) backendProcess = null;
      clearBackendPidFile();
      backendStopping = null;
    },
  );
  return backendStopping;
}

// App Sandbox denies the singleton socket bind, which reads as a held lock and
// quits the app on every launch. macOS reactivates bundled apps anyway.
const links = deepLink.createLinkQueue();
for (const link of deepLink.linksFromArgv(process.argv)) links.push(link);
// macOS hands a link over this event, also before ready on a cold start.
app.on("open-url", (event, url) => {
  event.preventDefault();
  const link = deepLink.parseLink(url);
  if (link) links.push({ url: link, source: "os-scheme" });
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
});

const gotTheLock = process.mas || app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.log("Another instance is already running, quitting...");
  app.quit();
  process.exit(0);
} else {
  app.on("second-instance", (event, commandLine, workingDirectory) => {
    for (const link of deepLink.linksFromArgv(commandLine)) links.push(link);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      mainWindow.show();
    }
  });
}

function setMacTrayIcon(style) {
  desktopSettings.saveDesktopSettings({ macTrayIcon: style });
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
  createTray();
  createMenu();
  if (style === "hidden" && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

function createTray() {
  const macStyle = desktopSettings.getDesktopSettings().macTrayIcon;
  if (process.platform === "darwin" && macStyle === "hidden") return;
  try {
    const { nativeImage } = require("electron");

    // Native APIs (Tray, nativeImage) can't load files from inside app.asar,
    // use the unpacked path so the OS sees a real file.
    const publicRoot = isDev
      ? path.join(appRoot, "public")
      : path.join(getUnpackedAppRoot(appRoot), "public");

    let trayIcon;
    if (process.platform === "darwin") {
      const monochrome = macStyle !== "color";
      const iconPath = path.join(
        publicRoot,
        "icons",
        monochrome ? "trayTemplate.png" : "16x16.png",
      );
      trayIcon = nativeImage.createFromPath(iconPath);
      trayIcon.setTemplateImage(monochrome);
    } else if (process.platform === "win32") {
      trayIcon = path.join(publicRoot, "icon.ico");
    } else {
      trayIcon = loadLinuxTrayIcon(nativeImage, publicRoot);
      if (!trayIcon) {
        logToFile("Tray icon not found, skipping the system tray");
        return;
      }
      if (/gnome/i.test(process.env.XDG_CURRENT_DESKTOP || "")) {
        logToFile(
          "GNOME shows tray icons only with the AppIndicator extension installed",
        );
      }
    }

    tray = new Tray(trayIcon);
    tray.setToolTip("Termix");

    const contextMenu = Menu.buildFromTemplate([
      {
        label: "Show Window",
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      {
        label: "Quit",
        click: () => {
          isQuitting = true;
          quitApp(app, mainWindow);
        },
      },
    ]);

    tray.setContextMenu(contextMenu);

    tray.on("click", () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) {
          mainWindow.hide();
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    });

    logToFile("System tray created");
  } catch (err) {
    tray = null;
    logToFile("Failed to create system tray:", err?.message || String(err));
  }
}

function loadLinuxTrayIcon(nativeImage, publicRoot) {
  const roots = [
    publicRoot,
    path.join(process.resourcesPath || "", "app.asar.unpacked", "public"),
  ];
  for (const root of roots) {
    for (const size of ["32x32", "24x24", "48x48"]) {
      const image = nativeImage.createFromPath(
        path.join(root, "icons", `${size}.png`),
      );
      if (!image.isEmpty()) return image;
    }
  }
  return null;
}

const CLIPBOARD_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-write",
  "clipboard-sanitized-write",
]);

/** A web link the user may open in their browser: http(s), no login in it. */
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

// Any web contents not set up by this file gets no webviews and no windows.
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
});

/** Makes termix:// links open this app. Installers register it too. */
function registerLinkScheme() {
  if (process.mas) return;
  try {
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(deepLink.SCHEME, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    } else {
      app.setAsDefaultProtocolClient(deepLink.SCHEME);
    }
  } catch (error) {
    logToFile("Could not register termix:// links:", String(error));
  }
}

function createWindow() {
  if (!canOpenWindow) return;
  const appVersion = app.getVersion();
  const electronVersion = process.versions.electron;
  const platform =
    process.platform === "win32"
      ? "Windows"
      : process.platform === "darwin"
        ? "macOS"
        : "Linux";

  const isMac = process.platform === "darwin";

  let place = null;
  try {
    place = restorePlace(
      desktopSettings.getDesktopSettings().windowPlace,
      screen.getAllDisplays().map((display) => display.workArea),
    );
  } catch (error) {
    logToFile("Could not read the saved window place:", String(error));
  }

  mainWindow = new BrowserWindow({
    width: place?.width ?? 1200,
    height: place?.height ?? 800,
    ...(place ? { x: place.x, y: place.y } : {}),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: "Termix",
    // The app draws its own title bar so it follows the active theme. macOS
    // keeps the traffic lights on top of it, Windows and Linux get the
    // native controls as an overlay whose colors the renderer keeps in sync.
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
    icon: path.join(
      appRoot,
      "public",
      process.platform === "win32" ? "icon.ico" : "icon.png",
    ),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: path.join(__dirname, "preload.js"),
      additionalArguments: [`--termix-backend-port=${backendPort}`],
      partition: termixSessionPartition,
      allowRunningInsecureContent: false,
      webviewTag: false,
      offscreen: false,
    },
    show: true,
  });
  if (place?.maximized) mainWindow.maximize();

  const ses = mainWindow.webContents.session;
  ses.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(CLIPBOARD_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((_contents, permission) =>
    CLIPBOARD_PERMISSIONS.has(permission),
  );

  if (process.platform !== "darwin") {
    mainWindow.setMenuBarVisibility(false);
  }

  const customUserAgent = `Termix-Desktop/${appVersion} (${platform}; Electron/${electronVersion})`;
  mainWindow.webContents.setUserAgent(customUserAgent);

  mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
    (details, callback) => {
      details.requestHeaders["X-Electron-App"] = "true";
      // Only the local backend gets the launch secret, never a linked server.
      if (isLocalBackendUrl(details.url, backendPort)) {
        details.requestHeaders["X-Termix-Launch"] = LAUNCH_SECRET;
      }

      details.requestHeaders["User-Agent"] = customUserAgent;

      // YouTube refuses embeds without a Referer, which file:// never sends.
      if (
        details.url.startsWith("https://www.youtube-nocookie.com/embed/") &&
        !details.requestHeaders.Referer
      ) {
        details.requestHeaders.Referer = "https://termix.site/";
      }

      // A linked frame token or host id request carries its own session as
      // the jwt, never a login remembered for that server (linked-server.cjs).
      const ownLogin = linkedServer.ownLoginFor(
        details.method,
        details.url,
        details.requestHeaders,
      );
      const rememberedJwt = ownLogin
        ? { name: "jwt", value: ownLogin }
        : getRememberedElectronAuthCookie("jwt", details.url);
      if (rememberedJwt) {
        setCookieHeaderValue(
          details.requestHeaders,
          rememberedJwt.name,
          rememberedJwt.value,
        );
      }

      callback({
        requestHeaders: linkedServer.applyLinkHeaders(
          details.url,
          details.requestHeaders,
        ),
      });
    },
  );

  if (isDev) {
    mainWindow.loadURL("http://localhost:5173");
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadURL(appProtocol.APP_INDEX_URL).catch((err) => {
      console.error("Failed to load file:", err);
    });
  }

  mainWindow.webContents.session.webRequest.onHeadersReceived(
    (details, callback) => {
      const headers = details.responseHeaders;

      if (headers) {
        if (
          shouldRelax(details, {
            dev: isDev,
            serverOrigins: [
              `http://127.0.0.1:${backendPort}`,
              `http://localhost:${backendPort}`,
              linkedServer.getLinkedServer()?.origin,
            ].filter(Boolean),
          })
        ) {
          relaxFrameHeaders(headers);
        }
        allowLinkedPluginSockets(details.url, headers, {
          localOrigins: [
            `http://127.0.0.1:${backendPort}`,
            `http://localhost:${backendPort}`,
          ],
          linkedServerUrl: linkedServer.getLinkedServer()?.serverUrl,
        });

        const setCookieHeaderName = getHeaderName(headers, "Set-Cookie");
        if (setCookieHeaderName) {
          const setCookieHeaders = Array.isArray(headers[setCookieHeaderName])
            ? headers[setCookieHeaderName]
            : [headers[setCookieHeaderName]];

          setCookieHeaders.forEach((cookie) => {
            rememberElectronAuthCookieFromHeader(details.url, cookie);
          });

          headers[setCookieHeaderName] = setCookieHeaders.map((cookie) => {
            let modified = cookie.replace(
              /;\s*SameSite=Strict/gi,
              "; SameSite=None",
            );
            modified = modified.replace(
              /;\s*SameSite=Lax/gi,
              "; SameSite=None",
            );
            if (!/;\s*samesite=/i.test(modified)) {
              modified += "; SameSite=None";
            }
            if (
              !modified.includes("Secure") &&
              details.url.startsWith("https")
            ) {
              modified += "; Secure";
            }
            return modified;
          });
        }
      }

      callback({ responseHeaders: headers });
    },
  );

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    mainWindow.focus();
  });

  setTimeout(() => {
    if (mainWindow && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  }, 3000);

  mainWindow.webContents.on(
    "did-fail-load",
    (event, errorCode, errorDescription, validatedURL) => {
      console.error(
        "Failed to load:",
        errorCode,
        errorDescription,
        validatedURL,
      );
    },
  );

  mainWindow.webContents.on("did-finish-load", () => {
    console.log("Frontend loaded successfully");
  });

  mainWindow.webContents.on("will-prevent-unload", (event) => {
    // Explicit Quit must not be vetoed by the renderer's connection guard.
    // In this Electron event, preventDefault allows the unload to proceed.
    if (isQuitting) event.preventDefault();
  });

  mainWindow.on("close", (event) => {
    try {
      desktopSettings.saveDesktopSettings({ windowPlace: placeOf(mainWindow) });
    } catch (error) {
      logToFile("Could not save the window place:", String(error));
    }
    const action = closeAction({
      isQuitting,
      hasTray: !!tray && !tray.isDestroyed(),
      platform: process.platform,
      env: process.env,
      closeToTray: desktopSettings.getDesktopSettings().closeToTray,
    });
    if (action === "quit") {
      isQuitting = true;
      app.quit();
    } else if (action === "hide") {
      event.preventDefault();
      mainWindow.hide();
      showTrayNoticeOnce();
    }
  });

  mainWindow.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      embeddedViews.destroyAll();
    }
  });

  const sendTitleBarVisible = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(
      "title-bar-visible-changed",
      titleBarVisible(mainWindow),
    );
  };
  mainWindow.on("enter-full-screen", sendTitleBarVisible);
  mainWindow.on("leave-full-screen", sendTitleBarVisible);

  mainWindow.on("closed", () => {
    embeddedViews.destroyAll();
    links.detach();
    mainWindow = null;
  });

  // Links open in the system browser; the app never opens a window of its
  // own for them.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalLinkUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  for (const name of ["will-navigate", "will-redirect"]) {
    // Frames inside the page (a linked server's login) move on their own.
    mainWindow.webContents.on(name, (event, url, _inPlace, isMainFrame) => {
      if ((event.isMainFrame ?? isMainFrame) === false) return;
      if (!isOwnPageUrl(url)) event.preventDefault();
    });
  }
}

ipc.handle("get-app-version", () => {
  return app.getVersion();
});

/** The window an IPC call came from, so the main window and the extra
 * windows (isolated views, sign-in) can each answer for themselves. */
function windowFor(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) return win;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  return null;
}

ipc.handle("get-platform", () => {
  return process.platform;
});

// The renderer asks once it listens, and gets the links that came first.
ipc.handle("deep-link:take", () => {
  links.attach((link) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("deep-link", link);
    }
  });
  return links.take();
});

// Whether the app-drawn title bar shows in the window that asks. Only the
// main window hides the native bar, and in full screen macOS hides the
// traffic lights, so the bar goes away there too.
function titleBarVisible(win) {
  return !!win && win === mainWindow && !win.isFullScreen();
}

ipc.handle("get-title-bar-visible", (event) => {
  return titleBarVisible(windowFor(event));
});

// The renderer sends the colors of the active theme so the window controls
// the system draws (Windows and Linux) match the app.
ipc.handle("set-title-bar-overlay", (event, colors) => {
  const win = windowFor(event);
  if (!win || process.platform === "darwin") return;
  const options = {};
  if (typeof colors?.color === "string" && colors.color) {
    options.color = colors.color;
  }
  if (typeof colors?.symbolColor === "string" && colors.symbolColor) {
    options.symbolColor = colors.symbolColor;
  }
  if (Object.keys(options).length === 0) return;
  try {
    win.setTitleBarOverlay(options);
  } catch (error) {
    logToFile("setTitleBarOverlay failed:", error);
  }
});

ipc.handle("get-embedded-server-status", () => {
  return {
    running:
      backendProcess !== null && !backendProcess.killed && !backendStartFailed,
    // A backend that is merely slow to boot reports no failure, so the
    // renderer keeps waiting for it. Only a classified failure means the
    // process is gone for good and waiting is pointless.
    failure: backendFailure,
    // Null in dev, where the dev runner owns the backend.
    pluginsListed: isDev ? null : backendPluginsListed,
    dataDir: isDev ? null : getBackendDataDir(),
  };
});

// External login through the system browser (RFC 8252)
ipc.handle("external-browser-login", async (_event, authUrl, callbackPort) => {
  if (!isExternalLoginUrl(authUrl)) {
    return { success: false, error: "Invalid authentication URL" };
  }
  if (!isCallbackPort(callbackPort)) {
    return { success: false, error: "Invalid callback port" };
  }
  return waitForExternalLogin({
    port: callbackPort,
    openBrowser: () => shell.openExternal(authUrl),
    log: logToFile,
  });
});

// Signs in to a login proxy in front of a server and hands back its cookies.
ipc.handle("proxy-sign-in", (_event, serverUrl, title) =>
  signInThroughProxy({
    BrowserWindow,
    session,
    parent: mainWindow,
    serverUrl,
    title,
  }),
);

// Desktop-only settings, such as whether hosts connect from this device or
// through the linked server by default.
ipc.handle("get-desktop-settings", () => {
  return {
    ...desktopSettings.getDesktopSettings(),
    // False when the OS has no protected storage, so nothing can be kept.
    keepWebLoginsAvailable: keptWebLogins.available(),
  };
});

ipc.handle("save-desktop-settings", async (_event, settings) => {
  const picked = desktopSettings.rendererSettings(settings);
  if (picked.keepWebLogins === true && !keptWebLogins.available()) {
    return { success: false, error: "No protected storage on this device" };
  }
  const wasKeeping =
    desktopSettings.getDesktopSettings().keepWebLogins === true;
  const result = desktopSettings.saveDesktopSettings(picked);
  if (wasKeeping && picked.keepWebLogins === false) {
    warnKeptLoginsNotCleared(await embeddedViews.forgetKeptLogins(), false);
  }
  return result;
});

// Text for the first close to tray notice, in the user's language. The main
// process has no translations of its own.
let trayNoticeText = null;

ipc.on("set-tray-notice-text", (_event, text) => {
  trayNoticeText = text;
});

function markTrayNoticeShown() {
  desktopSettings.saveDesktopSettings({ trayNoticeShown: true });
}

function showTrayNoticeOnce() {
  if (desktopSettings.getDesktopSettings().trayNoticeShown) return;
  try {
    showTrayNotice({
      platform: process.platform,
      tray,
      Notification,
      text: trayNoticeText,
      onShown: markTrayNoticeShown,
    });
  } catch (error) {
    logToFile("Failed to show the tray notice:", error.message);
  }
}

let appUpdater = null;

function startAppUpdater() {
  const kind = autoUpdates.getInstallKind({
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    mas: !!process.mas,
    env: process.env,
    execPath: process.execPath,
    resourcesPath: process.resourcesPath,
    exists: (target) => fs.existsSync(target),
    readFile: (target) => fs.readFileSync(target, "utf8"),
  });
  logToFile("Updater install kind:", kind);
  appUpdater = autoUpdates.createUpdater({
    currentVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    kind,
    getMode: () => desktopSettings.getDesktopSettings().updateMode,
    saveMode: (mode) =>
      desktopSettings.saveDesktopSettings({ updateMode: mode }),
    fetchReleases: async () => {
      const { net } = require("electron");
      const response = await net.fetch(autoUpdates.RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!response.ok) {
        throw new Error(`GitHub releases returned ${response.status}`);
      }
      return response.json();
    },
    loadAutoUpdater: () => require("electron-updater").autoUpdater,
    send: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("desktop-update-state", state);
      }
    },
    log: logToFile,
    beforeInstall: () => {
      isQuitting = true;
    },
    verifier: createReleaseVerifier({
      fetchAsset: async (tag, name) => {
        const { net } = require("electron");
        const response = await net.fetch(
          `${autoUpdates.DOWNLOAD_BASE}${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
        );
        if (response.status === 404) return null;
        if (!response.ok) {
          throw new Error(`${name} returned ${response.status}`);
        }
        return Buffer.from(await response.arrayBuffer());
      },
      verifyBundle: sigstoreBundleVerifier({
        cachePath: path.join(app.getPath("userData"), "sigstore-tuf"),
        log: logToFile,
      }),
      fetchRevocations: async () => {
        const { net } = require("electron");
        const response = await net.fetch(REVOCATIONS_URL);
        if (!response.ok) {
          throw new Error(`revocation list returned ${response.status}`);
        }
        const text = await response.text();
        if (text.length > 1024 * 1024)
          throw new Error("revocation list too big");
        return JSON.parse(text);
      },
      fs,
      log: logToFile,
    }),
    removeFile: (file) => {
      if (typeof file === "string" && file) fs.rmSync(file, { force: true });
    },
  });
  appUpdater.start();
}

ipc.handle("desktop-update-get-state", () => appUpdater?.getState() ?? null);
ipc.handle("diagnostics-desktop-log", () => readLogTail(fs, logFile));
// The failure screen's button. Opens the folder the app log is in.
ipc.handle("open-log-folder", async () => {
  const error = await shell.openPath(path.dirname(logFile));
  return error ? { success: false, error } : { success: true };
});
ipc.handle("desktop-update-check", () => appUpdater?.check() ?? null);
ipc.handle("desktop-update-download", () => appUpdater?.download() ?? null);
ipc.handle("desktop-update-install", () => appUpdater?.install() ?? false);
ipc.handle(
  "desktop-update-set-mode",
  (_event, mode) => appUpdater?.setMode(mode) ?? null,
);

// The server an older version of the app was pointed at, offered again when
// linking so upgraded installs do not have to look it up.
ipc.handle("get-previous-server-url", () => {
  return { serverUrl: desktopSettings.getPreviousServerUrl() };
});

function readSetting(key) {
  const settingsPath = path.join(app.getPath("userData"), "settings.json");
  if (!fs.existsSync(settingsPath)) return null;
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  return settings[key] !== undefined ? settings[key] : null;
}

ipc.handle("get-setting", (event, key) => {
  try {
    return readSetting(key);
  } catch (error) {
    console.error("Error reading setting:", error);
    return null;
  }
});

ipc.handle("set-setting", (_event, key, value) => {
  if (
    key === EXTERNAL_EDITOR_SETTING &&
    value &&
    !dialogChosenPaths.has(value)
  ) {
    return { success: false, error: "Choose the editor in the file dialog" };
  }
  try {
    const userDataPath = app.getPath("userData");
    const settingsPath = path.join(userDataPath, "settings.json");

    if (!fs.existsSync(userDataPath)) {
      fs.mkdirSync(userDataPath, { recursive: true });
    }

    let settings = {};
    if (fs.existsSync(settingsPath)) {
      const settingsData = fs.readFileSync(settingsPath, "utf8");
      settings = JSON.parse(settingsData);
    }

    settings[key] = value;
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
    return { success: true };
  } catch (error) {
    console.error("Error saving setting:", error);
    return { success: false, error: error.message };
  }
});

ipc.handle("clear-session-cookies", async () => {
  // First, so a failure in the cookie work below cannot skip it: logins kept
  // in embedded views end with the Termix login.
  try {
    void embeddedViews
      .forgetSessions()
      .then((kept) => warnKeptLoginsNotCleared(kept, true))
      .catch((error) =>
        logToFile("[web-logins] clearing failed:", String(error)),
      );
  } catch (error) {
    console.error("Failed to forget embedded view sessions:", error);
  }
  try {
    clearPersistedElectronAuthCookies();
    const ses = mainWindow?.webContents?.session;
    if (ses) {
      const cookies = await ses.cookies.get({});
      for (const cookie of cookies) {
        await ses.cookies.remove(getCookieRemovalUrl(cookie), cookie.name);
      }
    }
  } catch (error) {
    console.error("Failed to clear session cookies:", error);
  }
});

ipc.handle("clipboard-write-text", (_event, text) => {
  clipboard.writeText(text);
  return true;
});

ipc.handle("clipboard-read-text", () => clipboard.readText());

// A plugin's big download: the browser saves it straight from the backend.
ipc.handle("download-url", (_event, url) => {
  if (!mainWindow || !isPluginDownloadUrl(url, backendPort)) return false;
  mainWindow.webContents.downloadURL(url);
  return true;
});

ipc.handle("show-save-dialog", async (_event, options) => {
  return dialog.showSaveDialog(mainWindow, options);
});

ipc.handle("show-open-dialog", async (_event, options) => {
  const result = await dialog.showOpenDialog(mainWindow, options);
  for (const filePath of result.filePaths) dialogChosenPaths.add(filePath);
  return result;
});

ipc.handle("create-temp-file", async (_event, fileData) => {
  try {
    const result = tempFileManager.createTempFile(
      fileData?.fileName,
      fileData?.content,
      fileData?.encoding,
    );
    return { success: true, ...result };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipc.handle("create-temp-folder", async (_event, folderData) => {
  let tempDir = null;
  try {
    const result = tempFileManager.createTempFolder(
      folderData?.folderName || "files",
      folderData?.files || [],
    );
    return { success: true, ...result };
  } catch (error) {
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
    }
    return { success: false, error: error.message };
  }
});

ipc.handle("start-drag-to-desktop", (event, dragData) => {
  try {
    const tempPath = tempFileManager.getTempPath(dragData?.tempId);
    if (!tempPath) return { success: false, error: "Temporary file not found" };

    event.sender.startDrag({
      file: tempPath,
      icon: nativeImage.createEmpty(),
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Must run synchronously inside the renderer's dragstart, files must exist.
ipc.on("start-drag-files", (event, tempIds) => {
  try {
    const files = (Array.isArray(tempIds) ? tempIds : [])
      .map((id) => tempFileManager.getTempPath(id))
      .filter((p) => p && fs.existsSync(p));
    if (files.length === 0) return;
    event.sender.startDrag({
      file: files[0],
      files,
      icon: dragIcon(),
    });
  } catch (error) {
    logToFile("Failed to start drag:", error.message);
  }
});

ipc.handle("cleanup-temp-file", (_event, tempId) => {
  try {
    tempFileManager.cleanupTempFile(tempId);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

function createMenu() {
  if (process.platform === "darwin") {
    const template = [
      {
        label: app.name,
        submenu: [
          { role: "about" },
          {
            label: "Menu Bar Icon",
            submenu: [
              ["monochrome", "Monochrome"],
              ["color", "Color"],
              ["hidden", "Hidden"],
            ].map(([style, label]) => ({
              label,
              type: "radio",
              checked:
                desktopSettings.getDesktopSettings().macTrayIcon === style,
              click: () => setMacTrayIcon(style),
            })),
          },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      {
        label: "Window",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          { type: "separator" },
          { role: "front" },
          { type: "separator" },
          {
            label: app.name,
            accelerator: "CmdOrCtrl+0",
            click: () => {
              if (mainWindow && !mainWindow.isDestroyed()) {
                if (mainWindow.isMinimized()) mainWindow.restore();
                mainWindow.show();
                mainWindow.focus();
              } else {
                createWindow();
              }
            },
          },
          { role: "window" },
        ],
      },
    ];
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
  } else {
    Menu.setApplicationMenu(Menu.buildFromTemplate(windowsLinuxMenuTemplate()));
  }
}

app.whenReady().then(async () => {
  logToFile("=== App ready ===");
  registerLinkScheme();
  logToFile(
    "isDev:",
    isDev,
    "platform:",
    process.platform,
    "arch:",
    process.arch,
  );
  if (process.platform === "win32") {
    app.setAppUserModelId(windowsAppUserModelId);
  }
  createMenu();
  await clearElectronClientCacheIfBuildChanged();
  await clearElectronJwtCookiesAtStartup();

  if (!isDev) {
    backendPort = await findBackendPort();
    // The window loads while the backend starts; the page waits for it.
    void startBackendServer().then((result) =>
      logToFile("startBackendServer result:", result),
    );
  } else {
    logToFile(
      "Skipping embedded backend (isDev=true) - expecting the dev runner's backend",
    );
    if (isDevRunner()) {
      process.on("message", (msg) => void handleBackendRequest(msg));
    }
  }

  if (!isDev) {
    appProtocol.serveApp(
      session.fromPartition(termixSessionPartition),
      path.join(appRoot, "dist"),
    );
    movingStorage = true;
    try {
      await migrateFileStorage({
        BrowserWindow,
        partition: termixSessionPartition,
        markerPath: path.join(app.getPath("userData"), "app-origin.json"),
        // Where Chromium keeps localStorage of the persist:termix partition.
        storageDir: path.join(
          app.getPath("userData"),
          "Partitions",
          "termix",
          "Local Storage",
          "leveldb",
        ),
        appBlankUrl: appProtocol.APP_BLANK_URL,
        fs,
        path,
        log: logToFile,
      });
    } catch (error) {
      logToFile("Could not move saved settings:", error?.message || error);
    } finally {
      movingStorage = false;
    }
  }

  canOpenWindow = true;
  createWindow();
  createTray();
  startAppUpdater();
  desktopSettings.removeOldSyncFiles();
  tempFileManager.cleanupExpired();
  tempFileManager.startCleanupTimer();
  logToFile("=== Startup complete ===");
});

app.on("window-all-closed", () => {
  if (movingStorage) return;
  if (
    !tray ||
    tray.isDestroyed() ||
    desktopSettings.getDesktopSettings().closeToTray === false
  ) {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  } else if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on("before-quit", () => {
  isQuitting = true;
});

let backendStoppedForQuit = false;

// The app waits for the backend to exit before it goes, or the backend and
// its plugins keep their ports after the window is gone.
app.on("will-quit", (event) => {
  tempFileManager.cleanupAll();
  if (backendStoppedForQuit || !backendProcess) return;
  event.preventDefault();
  if (backendStopping) return;
  void stopBackendServer().finally(() => {
    backendStoppedForQuit = true;
    app.quit();
  });
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught Exception:", error);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});
