const { createHash, randomBytes, randomUUID } = require("node:crypto");
const {
  acceptedCertificate,
  isolatedUrl,
  KEPT_LOGIN_PARTITION_PREFIX,
  stayOnPages,
} = require("./isolated-window.cjs");

/**
 * @typedef {object} Target the page a view shows
 * @property {string} url
 * @property {boolean} ignoreCert
 * @property {string | null} [certificate]
 * @property {boolean} [downloads]
 * @property {string | null} [userId]
 * @property {string} [pluginId]
 *
 * @typedef {Target & { pluginId: string, expiresAt: number }} Grant
 *
 * @typedef {object} View
 * @property {import("electron").WebContentsView} view
 * @property {import("electron").Session} session
 * @property {string | null} partition
 * @property {string} url
 * @property {string} origin
 * @property {boolean} ignoreCert
 * @property {string | null} certificate
 * @property {{ username: string, password: string } | null} login
 * @property {Set<import("electron").BrowserWindow>} popups
 */

/** @param {Partial<import("electron").Rectangle>} [bounds] */
function cleanBounds(bounds) {
  /** @param {unknown} n */
  const value = (n) => Math.max(0, Math.round(Number(n) || 0));
  return {
    x: value(bounds?.x),
    y: value(bounds?.y),
    width: value(bounds?.width),
    height: value(bounds?.height),
  };
}

// This machine. Ports here change and get reused (desktop tunnels), so an
// address on it is no lasting identity for a login. Hosts are as URL writes
// them, so ::ffff:127.0.0.1 reads [::ffff:7f00:1].
/** @param {string} host */
function isLoopbackHost(host) {
  if (["[::1]", "[::]", "0.0.0.0"].includes(host)) return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(host)) return true;
  if (/^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)) return true;
  const name = host.endsWith(".") ? host.slice(0, -1) : host;
  return name === "localhost" || name.endsWith(".localhost");
}

const MAX_GRANTS = 500;
const CLEAR_METHODS = /** @type {const} */ ([
  "clearStorageData",
  "clearCache",
  "clearAuthCache",
  "closeAllConnections",
]);

/**
 * Native web views drawn inside the main window, for pages that do not work
 * in a sandboxed iframe. Each one is a WebContentsView in its own
 * non-persistent session, with the same limits as an isolated window: no
 * permissions, no downloads unless the grant allows them, http(s) and ws(s)
 * only. The renderer owns the
 * placement and sends the bounds of the element the view should cover.
 *
 * A plugin's page comes as a grant its backend made (ctx.desktop.grantView):
 * the backend sends the address, certificate rule and user here, the
 * renderer only names the grant. A plain url from the renderer never trusts a
 * bad certificate.
 *
 * A granted page keeps its login while the app runs: every view granted to
 * the same user, plugin, origin and certificate rule shares one in-memory
 * session, so a reload or a reopened tab is still signed in. Plain urls,
 * grants without a user and pages on this machine get a session of their own
 * that is cleared when the view closes. Signing out of Termix
 * (forgetSessions) starts a new generation, so nothing opened after it
 * reaches the sessions from before.
 *
 * With "Keep logins of web pages after restart" on (keptLogins), those
 * shared sessions are persistent instead, named from a secret kept sealed on
 * disk (kept-web-logins.cjs), and sign-out clears them too.
 * @param {{
 *   WebContentsView: typeof import("electron").WebContentsView,
 *   session: Pick<typeof import("electron").session, "fromPartition">,
 *   getMainWindow: () => import("electron").BrowserWindow | null,
 *   keptLogins?: {
 *     enabled: () => boolean,
 *     secret: () => string | null,
 *     remember: (partition: string) => void,
 *     clear: () => Promise<import("./types").ClearResult>,
 *   } | null,
 *   onLogin?: (id: string) => void,
 *   log?: import("./types").Log,
 * }} deps
 */
function createEmbeddedViews({
  WebContentsView,
  session,
  getMainWindow,
  keptLogins = null,
  onLogin = () => {},
  log = () => {},
}) {
  /** @type {Map<string, View>} */
  const views = new Map();
  /** @type {Map<string, Grant>} */
  const grants = new Map();
  let generation = 1;
  // Part of every kept login's name, so nothing else can work one out and
  // open that session.
  const secret = randomBytes(32).toString("hex");
  // Shared sessions of this generation, cleared at the next sign-out even
  // when no view uses them any more.
  /** @type {Set<import("electron").Session>} */
  const sharedSessions = new Set();
  /** @type {WeakSet<import("electron").Session>} */
  const lockedDown = new WeakSet();

  /** @param {Record<string, any>} [payload] */
  function addGrant(payload = {}) {
    const grant = String(payload.grant || "");
    const pluginId = String(payload.pluginId || "");
    const expiresAt = Number(payload.expiresAt);
    if (!/^[0-9a-f]{48}$/.test(grant) || !pluginId) {
      throw new Error("Bad view grant");
    }
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      throw new Error("Bad view grant");
    }
    const url = isolatedUrl(payload.url);
    const now = Date.now();
    for (const [id, entry] of grants) {
      if (entry.expiresAt <= now) grants.delete(id);
    }
    // The oldest go first.
    for (const id of grants.keys()) {
      if (grants.size < MAX_GRANTS) break;
      grants.delete(id);
    }
    grants.set(grant, {
      pluginId,
      url: url.href,
      ignoreCert: payload.ignoreCert === true && url.protocol === "https:",
      // The one untrusted certificate the person accepted for this page.
      certificate: acceptedCertificate(payload.certificate),
      downloads: payload.downloads === true,
      userId:
        typeof payload.userId === "string" && payload.userId
          ? payload.userId
          : null,
      expiresAt,
    });
    return { success: true };
  }

  /**
   * @param {unknown} grant
   * @param {unknown} pluginId
   */
  function grantFor(grant, pluginId) {
    const entry = grants.get(String(grant || ""));
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      grants.delete(String(grant));
      return null;
    }
    return entry.pluginId === String(pluginId || "") ? entry : null;
  }

  /**
   * The shared session a target's view uses, or null for one of its own.
   * @param {Target} target
   * @param {URL} url
   */
  function partitionFor(target, url) {
    if (!target.userId || isLoopbackHost(url.hostname)) return null;
    let keptSecret = null;
    try {
      keptSecret = keptLogins?.enabled() ? keptLogins.secret() : null;
    } catch (error) {
      log(`[embedded-view] kept logins unavailable: ${error}`);
    }
    const scope = JSON.stringify([
      "embedded-login",
      keptSecret ?? secret,
      keptSecret ? "kept" : generation,
      target.userId,
      target.pluginId,
      url.origin,
      target.ignoreCert === true,
      ...(target.certificate ? [target.certificate] : []),
      ...(target.downloads ? ["downloads"] : []),
    ]);
    const hash = createHash("sha256").update(scope).digest("hex");
    if (!keptSecret) return `${KEPT_LOGIN_PARTITION_PREFIX}${hash}`;
    const name = `persist:${KEPT_LOGIN_PARTITION_PREFIX}${hash}`;
    keptLogins?.remember(name);
    return name;
  }

  /**
   * Wipes the logins kept on disk and closes the views using them. Pages
   * kept only in memory stay signed in. Resolves with { cleared, saved }.
   */
  function forgetKeptLogins() {
    for (const [id, entry] of [...views]) {
      if (entry.partition?.startsWith("persist:")) destroy(id);
    }
    return keptLogins
      ? keptLogins.clear()
      : Promise.resolve({ cleared: true, saved: true });
  }

  /**
   * The same limits as an isolated window, set once per session.
   * @param {import("electron").Session} isolated
   * @param {boolean} downloads
   */
  function lockDown(isolated, downloads) {
    if (lockedDown.has(isolated)) return;
    lockedDown.add(isolated);
    isolated.setPermissionRequestHandler((_c, _p, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    // An allowed one asks where to save, as in a browser.
    if (!downloads) {
      isolated.on("will-download", (event) => event.preventDefault());
    }
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const protocol = new URL(details.url).protocol;
      callback({
        cancel: !["http:", "https:", "ws:", "wss:"].includes(protocol),
      });
    });
  }
  // Popups opened from a view, so a certificate error there is judged by
  // the view's rules.
  /** @type {WeakMap<import("electron").WebContents, View>} */
  const popupContents = new WeakMap();

  /** @param {string} id */
  function destroy(id) {
    const entry = views.get(id);
    if (!entry) return;
    views.delete(id);
    const main = getMainWindow();
    if (main && !main.isDestroyed()) {
      try {
        main.contentView.removeChildView(entry.view);
      } catch {
        /* already detached */
      }
    }
    for (const popup of [...entry.popups]) {
      if (!popup.isDestroyed()) popup.destroy();
    }
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
    // A shared session outlives its views until sign-out.
    if (entry.partition) return;
    void Promise.allSettled([
      entry.session.clearStorageData(),
      entry.session.clearCache(),
      entry.session.closeAllConnections(),
    ]);
  }

  function destroyAll() {
    for (const id of [...views.keys()]) destroy(id);
  }

  /**
   * Termix sign-out. At once: a new generation, so later opens get new
   * sessions, no grants and no views. Then each clear of the old shared
   * sessions runs on its own; one that fails is logged and its data stays
   * out of reach until the app quits. One sign-out can call this twice, and a
   * login made in between then has to sign in to its pages again.
   */
  function forgetSessions() {
    generation += 1;
    const retired = [...sharedSessions];
    sharedSessions.clear();
    grants.clear();
    destroyAll();
    // Views are gone already; the kept logins on disk go too.
    const kept = keptLogins ? keptLogins.clear() : Promise.resolve(undefined);
    return Promise.all(
      retired.flatMap((isolated) =>
        CLEAR_METHODS.map(async (method) => {
          try {
            await isolated[method]();
          } catch (error) {
            log(`[embedded-view] ${method} failed: ${error}`);
          }
        }),
      ),
    ).then(() => kept);
  }

  /**
   * @param {{
   *   id?: string,
   *   url?: string,
   *   grant?: string,
   *   pluginId?: string,
   *   bounds?: Partial<import("electron").Rectangle>,
   *   visible?: boolean,
   * }} [options]
   */
  function open(options = {}) {
    const main = getMainWindow();
    if (!main) throw new Error("No window to attach a view to");
    const id = String(options.id || "");
    if (!id) throw new Error("A view needs an id");
    /** @type {Target} */
    let target = { url: options.url ?? "", ignoreCert: false };
    if (options.grant !== undefined) {
      const granted = grantFor(options.grant, options.pluginId);
      // The renderer falls back to a sandboxed iframe from its server.
      if (!granted) return { success: false, error: "Unknown view grant" };
      target = granted;
    }
    const url = isolatedUrl(target.url);
    const ignoreCert = target.ignoreCert === true;
    const certificate = target.certificate ?? null;
    const partition = partitionFor(target, url);
    const existing = views.get(id);
    if (existing) {
      if (
        existing.url === url.href &&
        existing.ignoreCert === ignoreCert &&
        existing.certificate === certificate &&
        existing.partition === partition
      ) {
        setBounds(id, options.bounds);
        setVisible(id, options.visible !== false);
        return { success: true };
      }
      destroy(id);
    }

    const isolated = session.fromPartition(
      partition ?? `embedded-view-${randomUUID()}`,
      {
        cache: false,
      },
    );
    lockDown(isolated, target.downloads === true);
    if (partition) sharedSessions.add(isolated);

    /** @type {import("electron").WebPreferences} */
    const preferences = {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // Middle clicks on links never open windows of their own.
      disableBlinkFeatures: "Auxclick",
    };
    const view = new WebContentsView({ webPreferences: preferences });
    /** @type {View} */
    const entry = {
      view,
      session: isolated,
      partition,
      url: url.href,
      origin: url.origin,
      ignoreCert,
      certificate,
      login: null,
      popups: new Set(),
    };
    /** @param {string} target */
    const canNavigate = (target) => {
      try {
        return target === "about:blank" || !!isolatedUrl(target);
      } catch {
        return false;
      }
    };
    // The view and every popup it opens follow the same rules.
    /** @param {import("electron").WebContents} contents */
    const guard = (contents) => {
      stayOnPages(contents, canNavigate);
      contents.on("will-attach-webview", (event) => event.preventDefault());
      contents.setWindowOpenHandler(({ url: target }) =>
        canNavigate(target)
          ? {
              action: "allow",
              overrideBrowserWindowOptions: { webPreferences: preferences },
            }
          : { action: "deny" },
      );
      contents.on("did-create-window", (popup) => {
        entry.popups.add(popup);
        popup.setMenu?.(null);
        popupContents.set(popup.webContents, entry);
        guard(popup.webContents);
        popup.once("closed", () => entry.popups.delete(popup));
      });
    };
    guard(view.webContents);

    views.set(id, entry);
    main.contentView.addChildView(view);
    setBounds(id, options.bounds);
    setVisible(id, options.visible !== false);
    view.webContents.loadURL(url.href).catch(() => {});
    return { success: true };
  }

  /**
   * @param {string} id
   * @param {Partial<import("electron").Rectangle>} [bounds]
   */
  function setBounds(id, bounds) {
    const entry = views.get(id);
    if (entry) entry.view.setBounds(cleanBounds(bounds));
  }

  /**
   * @param {string} id
   * @param {boolean} visible
   */
  function setVisible(id, visible) {
    const entry = views.get(id);
    if (entry) entry.view.setVisible(!!visible);
  }

  /**
   * The tab's own buttons.
   * @param {string} id
   * @param {"reload" | "back"} action
   */
  function navigate(id, action) {
    const contents = views.get(id)?.view.webContents;
    if (!contents || contents.isDestroyed()) return;
    if (action === "reload") contents.reload();
    else if (contents.navigationHistory.canGoBack()) {
      contents.navigationHistory.goBack();
    }
  }

  /**
   * What the person typed for a page that asked with HTTP auth.
   * @param {string} id
   * @param {string} username
   * @param {string} password
   */
  function signIn(id, username, password) {
    const entry = views.get(id);
    if (!entry || entry.view.webContents.isDestroyed()) return;
    entry.login = { username, password };
    entry.view.webContents.reload();
  }

  /**
   * Answers a page's HTTP auth once, else asks for a login in the tab.
   * @param {{ preventDefault: () => void }} event
   * @param {import("electron").WebContents | null} contents
   * @param {Partial<import("electron").AuthInfo> | undefined} authInfo
   * @param {(username?: string, password?: string) => void} callback
   */
  function handleLogin(event, contents, authInfo, callback) {
    for (const [id, entry] of views) {
      if (entry.view.webContents !== contents) continue;
      event.preventDefault();
      const { login } = entry;
      entry.login = null;
      const own = new URL(entry.origin);
      const port = own.port || (own.protocol === "https:" ? "443" : "80");
      const asked =
        !authInfo?.isProxy &&
        authInfo?.host === own.hostname &&
        String(authInfo?.port) === port;
      if (asked && login) callback(login.username, login.password);
      else {
        callback();
        if (asked) onLogin(id);
      }
      return true;
    }
    return false;
  }

  /**
   * @param {{ preventDefault: () => void }} event
   * @param {import("electron").WebContents} contents
   * @param {string} url
   * @param {(allowed: boolean) => void} callback
   * @param {Pick<import("electron").Certificate, "fingerprint">} [shown]
   */
  function handleCertificateError(event, contents, url, callback, shown) {
    const candidates = [...views.values()];
    const popupOwner = popupContents.get(contents);
    if (popupOwner) candidates.unshift(popupOwner);
    for (const entry of candidates) {
      if (entry !== popupOwner && entry.view.webContents !== contents) continue;
      event.preventDefault();
      let allowed = false;
      try {
        allowed =
          new URL(url).origin === entry.origin &&
          (entry.ignoreCert ||
            (!!entry.certificate && entry.certificate === shown?.fingerprint));
      } catch {
        /* malformed URL is refused */
      }
      callback(allowed);
      return true;
    }
    return false;
  }

  return {
    addGrant,
    open,
    setBounds,
    setVisible,
    destroy,
    destroyAll,
    forgetSessions,
    forgetKeptLogins,
    navigate,
    signIn,
    handleLogin,
    handleCertificateError,
  };
}

module.exports = { createEmbeddedViews, cleanBounds };
