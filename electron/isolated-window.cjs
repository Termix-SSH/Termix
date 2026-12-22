const { randomUUID } = require("node:crypto");

// Core turns a plugin's partition label into this name (plugins/ctx.ts), so
// no caller can name the app's own session, an embedded view's kept login or
// another plugin's session.
const PLUGIN_PARTITION = /^plugin-window-[0-9a-f]{64}$/;

// Kept logins of embedded views (embedded-view.cjs).
const KEPT_LOGIN_PARTITION_PREFIX = "embedded-login-";

/** A fingerprint as Node writes it (AB:CD:..) in Electron's sha256/ form. */
function acceptedCertificate(value) {
  const hex = typeof value === "string" ? value.replace(/:/g, "") : "";
  return /^[0-9a-f]{64}$/i.test(hex)
    ? `sha256/${Buffer.from(hex, "hex").toString("base64")}`
    : null;
}

function isolatedUrl(value) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error(
      "Isolated windows require an HTTP(S) URL without embedded credentials",
    );
  }
  return url;
}

/**
 * Opens a BrowserWindow in its own non-persistent session, isolated from the
 * main Termix window's cookies and storage. Used for any URL a plugin wants
 * shown without sharing Termix's own session (a tunnelled or direct host web
 * UI today; core has no other caller yet).
 *
 * Two ways in, both trusted: the renderer's own IPC call (checked against the
 * main window's webContents before reaching here) and the embedded backend's
 * fork IPC request (trusted because it is this app's own forked process, not
 * arbitrary web content -- see the "backend-request" handler below).
 */
function createIsolatedWindows({ BrowserWindow, session, getMainWindow }) {
  const certificates = new WeakMap();
  async function open(options = {}) {
    const main = getMainWindow();
    if (!main) {
      throw new Error("No window to attach an isolated window to");
    }
    const url = isolatedUrl(options.url);
    if (
      options.partition &&
      !PLUGIN_PARTITION.test(String(options.partition))
    ) {
      throw new Error("Isolated windows can only use their own session");
    }
    const isolated = session.fromPartition(
      options.partition || `isolated-window-${randomUUID()}`,
      { cache: false },
    );
    isolated.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    isolated.setPermissionCheckHandler(() => false);
    if (options.downloads !== true) {
      isolated.on("will-download", (event) => event.preventDefault());
    }
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const protocol = new URL(details.url).protocol;
      callback({
        cancel: !["http:", "https:", "ws:", "wss:"].includes(protocol),
      });
    });
    const preferences = {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
      // Middle clicks on links never open windows of their own.
      disableBlinkFeatures: "Auxclick",
    };
    const windows = new Set();
    const certificate = acceptedCertificate(options.certificate);
    const trusted = {
      origin: url.origin,
      any: options.ignoreCert === true,
      certificate,
    };
    const configure = (win) => {
      windows.add(win);
      certificates.set(win.webContents, trusted);
      win.setMenu(null);
      const canNavigate = (target) => {
        try {
          return target === "about:blank" || !!isolatedUrl(target);
        } catch {
          return false;
        }
      };
      for (const name of ["will-navigate", "will-redirect"]) {
        win.webContents.on(name, (event, target) => {
          if (!canNavigate(target)) event.preventDefault();
        });
      }
      win.webContents.setWindowOpenHandler(({ url: target }) =>
        canNavigate(target)
          ? {
              action: "allow",
              overrideBrowserWindowOptions: { webPreferences: preferences },
            }
          : { action: "deny" },
      );
      win.webContents.on("did-create-window", configure);
      win.on("closed", () => {
        windows.delete(win);
        if (windows.size === 0) {
          void Promise.allSettled([
            isolated.clearStorageData(),
            isolated.clearCache(),
            isolated.closeAllConnections(),
          ]);
        }
      });
    };
    const win = new BrowserWindow({
      width: 1100,
      height: 800,
      title: options.title || url.hostname,
      webPreferences: preferences,
    });
    configure(win);
    const close = () => {
      for (const child of [...windows])
        if (!child.isDestroyed()) child.destroy();
    };
    main.once("closed", close);
    win.once("closed", () => {
      main.removeListener("closed", close);
      close();
    });
    try {
      await win.loadURL(url.href);
    } catch (error) {
      close();
      throw error;
    }
    return { success: true };
  }
  function handleCertificateError(event, contents, url, callback, shown) {
    const trusted = certificates.get(contents);
    if (!trusted) return false;
    event.preventDefault();
    let allowed = false;
    try {
      allowed =
        trusted.origin === new URL(url).origin &&
        (trusted.any ||
          (!!trusted.certificate &&
            trusted.certificate === shown?.fingerprint));
    } catch {
      /* malformed URL is refused */
    }
    callback(allowed);
    return true;
  }
  return { open, handleCertificateError };
}
module.exports = {
  acceptedCertificate,
  createIsolatedWindows,
  isolatedUrl,
  KEPT_LOGIN_PARTITION_PREFIX,
};
