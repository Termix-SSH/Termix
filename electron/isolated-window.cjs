const { randomUUID } = require("node:crypto");
const { errorCode } = require("./error-text.cjs");

// Core turns a plugin's partition label into this name (plugins/ctx.ts), so
// no caller can name the app's own session, an embedded view's kept login or
// another plugin's session.
const PLUGIN_PARTITION = /^plugin-window-[0-9a-f]{64}$/;

// Kept logins of embedded views (embedded-view.cjs).
const KEPT_LOGIN_PARTITION_PREFIX = "embedded-login-";

/**
 * A fingerprint as Node writes it (AB:CD:..) in Electron's sha256/ form.
 * @param {unknown} value
 */
function acceptedCertificate(value) {
  const hex = typeof value === "string" ? value.replace(/:/g, "") : "";
  return /^[0-9a-f]{64}$/i.test(hex)
    ? `sha256/${Buffer.from(hex, "hex").toString("base64")}`
    : null;
}

/** @param {string} value */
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
 * Stops a page from moving to an address it may not open.
 * @param {import("electron").WebContents} contents
 * @param {(url: string) => boolean} allowed
 */
function stayOnPages(contents, allowed) {
  /** @param {import("electron").Event<{ url: string }>} event */
  const check = (event) => {
    if (!allowed(event.url)) event.preventDefault();
  };
  contents.on("will-navigate", check);
  contents.on("will-redirect", check);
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
 * @param {{
 *   BrowserWindow: typeof import("electron").BrowserWindow,
 *   session: Pick<typeof import("electron").session, "fromPartition">,
 *   getMainWindow: () => import("electron").BrowserWindow | null,
 * }} deps
 */
function createIsolatedWindows({ BrowserWindow, session, getMainWindow }) {
  /** @type {WeakMap<import("electron").WebContents, { origin: string, any: boolean, certificate: string | null, downloads: boolean }>} */
  const certificates = new WeakMap();
  // A plugin's windows share one session, so it is set up once and cleared
  // when the last of them closes.
  /** @type {WeakMap<import("electron").Session, Set<import("electron").BrowserWindow>>} */
  const sessionWindows = new WeakMap();

  /** @param {import("electron").Session} isolated */
  function windowsOf(isolated) {
    const known = sessionWindows.get(isolated);
    if (known) return known;
    /** @type {Set<import("electron").BrowserWindow>} */
    const all = new Set();
    sessionWindows.set(isolated, all);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    isolated.setPermissionCheckHandler(() => false);
    isolated.on("will-download", (event, _item, contents) => {
      if (!certificates.get(contents)?.downloads) event.preventDefault();
    });
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const protocol = new URL(details.url).protocol;
      callback({
        cancel: !["http:", "https:", "ws:", "wss:"].includes(protocol),
      });
    });
    return all;
  }

  /**
   * @param {{
   *   url?: string,
   *   partition?: string,
   *   title?: string,
   *   downloads?: boolean,
   *   ignoreCert?: boolean,
   *   certificate?: string,
   * }} [options]
   */
  async function open(options = {}) {
    const main = getMainWindow();
    if (!main) {
      throw new Error("No window to attach an isolated window to");
    }
    const url = isolatedUrl(options.url ?? "");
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
    const sharing = windowsOf(isolated);
    /** @type {import("electron").WebPreferences} */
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
    /** @type {Set<import("electron").BrowserWindow>} */
    const windows = new Set();
    const certificate = acceptedCertificate(options.certificate);
    const trusted = {
      origin: url.origin,
      any: options.ignoreCert === true,
      certificate,
      downloads: options.downloads === true,
    };
    /** @param {import("electron").BrowserWindow} win */
    const configure = (win) => {
      windows.add(win);
      sharing.add(win);
      certificates.set(win.webContents, trusted);
      win.setMenu(null);
      /** @param {string} target */
      const canNavigate = (target) => {
        try {
          return target === "about:blank" || !!isolatedUrl(target);
        } catch {
          return false;
        }
      };
      stayOnPages(win.webContents, canNavigate);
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
        sharing.delete(win);
        if (sharing.size === 0) {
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
      // The page moved on by itself before it was done loading.
      if (errorCode(error) === "ERR_ABORTED" && !win.isDestroyed()) {
        return { success: true };
      }
      close();
      throw error;
    }
    return { success: true };
  }
  /**
   * @param {{ preventDefault: () => void }} event
   * @param {import("electron").WebContents} contents
   * @param {string} url
   * @param {(allowed: boolean) => void} callback
   * @param {Pick<import("electron").Certificate, "fingerprint">} [shown]
   */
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
  stayOnPages,
};
