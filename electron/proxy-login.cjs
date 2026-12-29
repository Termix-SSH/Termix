// Signing in to a login proxy (Authelia, Authentik, oauth2-proxy, ...) in
// front of a server the desktop links to. The proxy's page opens in its own
// window with a throwaway session; once requests reach Termix, the proxy's
// cookies for that server go back to the caller as one Cookie header value,
// which the link then sends like any other proxy header.

const crypto = require("node:crypto");

const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The server's base URL as http(s) without query or hash, or null.
 * @param {unknown} value
 */
function proxyLoginBase(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * The proxy's cookies as a Cookie header value. Termix's own are left out.
 * @param {{ name: string, value?: string }[]} cookies
 */
function cookieHeader(cookies) {
  return (Array.isArray(cookies) ? cookies : [])
    .filter(
      (cookie) =>
        cookie &&
        typeof cookie.name === "string" &&
        cookie.name &&
        !/^(__Host-)?jwt$/.test(cookie.name) &&
        !/[;\r\n]/.test(String(cookie.value ?? "")),
    )
    .map((cookie) => `${cookie.name}=${cookie.value ?? ""}`)
    .join("; ");
}

/**
 * True once Termix itself answers, not the proxy's login page.
 * @param {Pick<import("electron").Session, "fetch">} ses
 * @param {string} base
 */
async function reachesTermix(ses, base) {
  try {
    const response = await ses.fetch(`${base}/health`, {
      redirect: "manual",
    });
    const type = response.headers.get("content-type") || "";
    return response.status < 300 && type.includes("application/json");
  } catch {
    return false;
  }
}

/**
 * Opens the proxy's sign in page and resolves with { cookie } once Termix
 * answers through it, or { cancelled: true } when the window is closed or
 * the time runs out.
 * @param {{
 *   BrowserWindow: typeof import("electron").BrowserWindow,
 *   session: typeof import("electron").session,
 *   parent?: import("electron").BrowserWindow | null,
 *   serverUrl: string,
 *   title?: string,
 *   timeoutMs?: number,
 * }} options
 * @returns {Promise<import("../src/types/desktop-bridge.js").ProxySignInResult>}
 */
function signInThroughProxy({
  BrowserWindow,
  session,
  parent,
  serverUrl,
  title = "Sign in",
  timeoutMs = SIGN_IN_TIMEOUT_MS,
}) {
  const base = proxyLoginBase(serverUrl);
  if (!base) return Promise.resolve({ error: "Invalid server URL" });
  const ses = session.fromPartition(`proxy-login-${crypto.randomUUID()}`);
  // Without handlers Electron says yes to the camera, location and the rest.
  ses.setPermissionRequestHandler((_contents, _permission, answer) =>
    answer(false),
  );
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (event) => event.preventDefault());
  const win = new BrowserWindow({
    parent: parent || undefined,
    modal: !!parent,
    width: 520,
    height: 720,
    title,
    autoHideMenuBar: true,
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  // Links that open new windows stay out of the app.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  return new Promise((resolve) => {
    let done = false;
    /** @param {import("../src/types/desktop-bridge.js").ProxySignInResult} result */
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!win.isDestroyed()) win.close();
      void ses.clearStorageData().catch(() => {});
      resolve(result);
    };
    const timer = setTimeout(() => finish({ cancelled: true }), timeoutMs);
    timer.unref?.();
    win.on("closed", () => finish({ cancelled: true }));
    const finishOnceIn = async () => {
      if (done || !(await reachesTermix(ses, base))) return;
      const cookie = cookieHeader(await ses.cookies.get({ url: base }));
      finish({ cookie });
    };
    win.webContents.on("did-finish-load", () => {
      // The next page tries again.
      finishOnceIn().catch(() => {});
    });
    win.loadURL(base).catch(() => {});
  });
}

module.exports = {
  SIGN_IN_TIMEOUT_MS,
  proxyLoginBase,
  cookieHeader,
  reachesTermix,
  signInThroughProxy,
};
