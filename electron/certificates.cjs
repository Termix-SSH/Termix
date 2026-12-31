// Which TLS certificates the desktop app accepts, and which client
// certificate it presents.

const tls = require("tls");
const linkedServer = require("./linked-server.cjs");

/**
 * Node only trusts its own Mozilla CA list, while the page trusts the
 * system's. Merging the system store in makes main accept the same company or
 * reverse proxy CA the page does.
 */
function trustSystemCertificates() {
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
}

const INSECURE_MODE_VALUES = new Set(["true", "1", "yes"]);

function isInsecureModeEnabled() {
  return INSECURE_MODE_VALUES.has(
    String(process.env.ENABLE_INSECURE_MODE || "")
      .trim()
      .toLowerCase(),
  );
}

/** @param {string} hostname */
function isPrivateNetworkHost(hostname) {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (["localhost", "127.0.0.1", "::1"].includes(normalized)) return true;

  const ipv4 = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  return normalized.includes(":") && /^f[cd]/.test(normalized);
}

/** @param {string} url */
function isInvalidCertificateAllowedForUrl(url) {
  if (isInsecureModeEnabled()) return true;

  try {
    if (isPrivateNetworkHost(new URL(url).hostname)) return true;
  } catch {
    // Not a URL, so not a private one either.
  }

  // Otherwise only the server this desktop is linked to, when its link
  // allows a self-signed certificate.
  if (!linkedServer.getLinkedServer()?.allowInvalidCertificate) return false;
  return linkedServer.isLinkedOrigin(url);
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "dialog">,
 *   state: import("./types").AppState,
 *   isolatedWindows: Pick<import("./types").IsolatedWindows, "handleCertificateError">,
 *   embeddedViews: Pick<import("./types").EmbeddedViews, "handleCertificateError" | "handleLogin">,
 *   log: import("./types").Log,
 * }} deps
 */
function registerCertificateEvents({
  electron: { app, dialog },
  state,
  isolatedWindows,
  embeddedViews,
  log,
}) {
  // Mutual TLS for the linked server: Chromium asks which certificate from the
  // OS store to present. Other origins keep Chromium's default (none).
  const chosenClientCerts = new Map();
  // A page asks for several files at once, and one question answers them all.
  /** @type {Map<string, Promise<import("electron").Certificate | null>>} */
  const openQuestions = new Map();

  /**
   * @param {string} origin
   * @param {import("electron").Certificate[]} list
   */
  async function askForCertificate(origin, list) {
    const offered = list.slice(0, 8);
    /** @type {import("electron").MessageBoxOptions} */
    const question = {
      type: "question",
      title: "Client certificate",
      message: "Choose the certificate for this server",
      detail: origin,
      buttons: [...offered.map((cert) => cert.subjectName), "Cancel"],
      cancelId: offered.length,
    };
    try {
      const { response } = state.mainWindow
        ? await dialog.showMessageBox(state.mainWindow, question)
        : await dialog.showMessageBox(question);
      return offered[response] ?? null;
    } catch (error) {
      log("Could not ask for a client certificate:", String(error));
      return null;
    }
  }

  app.on(
    "select-client-certificate",
    async (event, _contents, url, list, callback) => {
      if (!linkedServer.isLinkedOrigin(url) || !list.length) return;
      event.preventDefault();
      const origin = new URL(url).origin;
      const remembered = list.find(
        (cert) => cert.fingerprint === chosenClientCerts.get(origin),
      );
      let chosen = remembered || (list.length === 1 ? list[0] : null);
      if (!chosen) {
        let asked = openQuestions.get(origin);
        if (!asked) {
          asked = askForCertificate(origin, list);
          openQuestions.set(origin, asked);
        }
        chosen = await asked;
        openQuestions.delete(origin);
      }
      if (chosen) chosenClientCerts.set(origin, chosen.fingerprint);
      callback(chosen ?? undefined);
    },
  );

  app.on(
    "certificate-error",
    (event, contents, url, error, certificate, callback) => {
      for (const owner of [isolatedWindows, embeddedViews]) {
        if (
          owner.handleCertificateError(
            event,
            contents,
            url,
            callback,
            certificate,
          )
        )
          return;
      }
      if (!isInvalidCertificateAllowedForUrl(url)) {
        callback(false);
        return;
      }
      event.preventDefault();
      log("Allowed invalid certificate for configured server", {
        url,
        error,
        issuer: certificate?.issuerName,
        subject: certificate?.subjectName,
      });
      callback(true);
    },
  );

  // A reverse proxy in front of the linked server may ask for basic auth; the
  // link's saved username and password answer it. Anything else gets the
  // default behaviour.
  app.on("login", (event, contents, details, authInfo, callback) => {
    if (embeddedViews.handleLogin(event, contents, authInfo, callback)) return;
    const credentials = linkedServer.answerLogin(authInfo, details?.url);
    if (!credentials) return;
    event.preventDefault();
    callback(credentials.username, credentials.password || "");
  });
}

module.exports = {
  trustSystemCertificates,
  isInsecureModeEnabled,
  isInvalidCertificateAllowedForUrl,
  registerCertificateEvents,
};
