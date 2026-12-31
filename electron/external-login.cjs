/**
 * The login URL a server hands the desktop app goes to shell.openExternal,
 * so only web pages pass: any other scheme (file:, smb:, ms-msdt:, ...)
 * would launch whatever OS handler is registered for it.
 * @param {string} value
 */
function isExternalLoginUrl(value) {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * A non-privileged port for the loopback callback listener.
 * @param {number} value
 */
function isCallbackPort(value) {
  return Number.isInteger(value) && value >= 1024 && value <= 65535;
}

/**
 * The random text a login page makes for one login.
 * @param {unknown} value
 */
function isCallbackState(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{22,128}$/.test(value);
}

/** @typedef {import("../src/types/desktop-bridge.js").ExternalLoginResult} LoginResult */

const CALLBACK_PATH = "/oidc-callback";
const TIMEOUT_MS = 5 * 60 * 1000;
// After the result, the tab may be reloaded or opened again from history.
// It still gets the page instead of "connection refused" for a while.
const GRACE_MS = 60 * 1000;

/** @type {Record<string, string>} */
const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** @param {string} text */
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** @param {string} title */
function resultPage(title) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Termix</title></head><body style="font-family:sans-serif;background:#18181b;color:#e4e4e7;padding:3rem"><h2>${escapeHtml(title)}</h2><p>You can close this tab and return to Termix.</p><script>window.close()</script></body></html>`;
}

/**
 * What the server sent back, or null when this is no answer to a login.
 * @param {URL} url
 * @returns {LoginResult | null}
 */
function readCallback(url) {
  if (url.searchParams.get("second_factor") === "1") {
    if (!url.searchParams.get("temp_token")) return null;
    return {
      success: false,
      secondFactor: true,
      tempToken: url.searchParams.get("temp_token"),
      factors: url.searchParams.get("second_factors"),
    };
  }
  if (url.searchParams.get("success") === "true") {
    const token = url.searchParams.get("token");
    return token ? { success: true, token } : null;
  }
  const error = url.searchParams.get("error");
  return error ? { success: false, error } : null;
}

/** @type {{ cancel: (reason: string) => void } | null} */
let current = null;

/**
 * Waits for the identity provider to send the browser back to
 * http://localhost:<port>/oidc-callback. Listens on 127.0.0.1 and ::1, since
 * a browser may send localhost to either one. A new login stops the one
 * before it. Resolves once with the result. Only an answer with this login's
 * state counts. The sign in page of a server before 27.1 gives none.
 * @param {{
 *   http?: Pick<typeof import("http"), "createServer">,
 *   port: number,
 *   state?: string,
 *   openBrowser: () => unknown,
 *   timeoutMs?: number,
 *   graceMs?: number,
 *   log?: import("./types").Log,
 * }} options
 * @returns {Promise<LoginResult>}
 */
function waitForExternalLogin({
  http = require("http"),
  port,
  state,
  openBrowser,
  timeoutMs = TIMEOUT_MS,
  graceMs = GRACE_MS,
  log = () => {},
}) {
  if (current) current.cancel("Another sign-in started");

  return new Promise((resolve) => {
    /** @type {import("http").Server[]} */
    const servers = [];
    let settled = false;
    let resultTitle = "";
    /** @type {NodeJS.Timeout | undefined} */
    let closeTimer;

    const closeAll = () => {
      for (const server of servers) {
        try {
          server.close();
        } catch {
          // already closed
        }
      }
    };

    /** @param {LoginResult} result */
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resultTitle =
        result.success || result.secondFactor
          ? "Authentication successful!"
          : "Authentication failed.";
      if (current === attempt) current = null;
      closeTimer = setTimeout(closeAll, graceMs);
      closeTimer.unref?.();
      resolve(result);
    };

    /** @type {import("http").RequestListener} */
    const handle = (req, res) => {
      // Added to the origin, since a path like "//" is no address of its own.
      const url = new URL(`http://localhost:${port}${req.url || "/"}`);
      // The browser comes back as a page of its own. A request another page
      // makes in the background is not the login.
      const dest = req.headers["sec-fetch-dest"];
      const isPage =
        url.pathname === CALLBACK_PATH && (!dest || dest === "document");
      const isOurs = !state || url.searchParams.get("state") === state;
      const result = isOurs ? readCallback(url) : null;
      if (!isPage || (!settled && !result)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      if (settled || !result) {
        res.end(resultPage(resultTitle));
        return;
      }
      res.end(
        resultPage(
          result.success || result.secondFactor
            ? "Authentication successful!"
            : "Authentication failed.",
        ),
      );
      finish(result);
    };

    const attempt = {
      /** @param {string} reason */
      cancel: (reason) => {
        finish({ success: false, error: reason });
        clearTimeout(closeTimer);
        closeAll();
      },
    };
    current = attempt;

    const timeout = setTimeout(
      () => attempt.cancel("External login timed out"),
      timeoutMs,
    );

    const hosts = ["127.0.0.1", "::1"];
    let listening = 0;
    let failed = 0;
    for (const host of hosts) {
      const server = http.createServer(handle);
      servers.push(server);
      server.once("error", (error) => {
        failed++;
        log(`[oidc] callback listener on ${host} failed: ${error.message}`);
        // One loopback family is enough; fail only when none listens.
        if (failed === hosts.length) {
          attempt.cancel(error.message);
        } else if (listening + failed === hosts.length && listening > 0) {
          start();
        }
      });
      server.listen(port, host, () => {
        listening++;
        if (listening + failed === hosts.length) start();
      });
    }

    let started = false;
    function start() {
      if (started || settled) return;
      started = true;
      Promise.resolve()
        .then(() => openBrowser())
        .catch((error) =>
          attempt.cancel(
            error instanceof Error ? error.message : String(error),
          ),
        );
    }
  });
}

module.exports = {
  isExternalLoginUrl,
  isCallbackPort,
  isCallbackState,
  waitForExternalLogin,
  CALLBACK_PATH,
};
