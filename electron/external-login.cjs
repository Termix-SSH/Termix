/**
 * The login URL a server hands the desktop app goes to shell.openExternal,
 * so only web pages pass: any other scheme (file:, smb:, ms-msdt:, ...)
 * would launch whatever OS handler is registered for it.
 */
function isExternalLoginUrl(value) {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/** A non-privileged port for the loopback callback listener. */
function isCallbackPort(value) {
  return Number.isInteger(value) && value >= 1024 && value <= 65535;
}

const CALLBACK_PATH = "/oidc-callback";
const TIMEOUT_MS = 5 * 60 * 1000;
// After the result, the tab may be reloaded or opened again from history.
// It still gets the page instead of "connection refused" for a while.
const GRACE_MS = 60 * 1000;

function escapeHtml(text) {
  return String(text).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
}

function resultPage(title) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Termix</title></head><body style="font-family:sans-serif;background:#18181b;color:#e4e4e7;padding:3rem"><h2>${escapeHtml(title)}</h2><p>You can close this tab and return to Termix.</p><script>window.close()</script></body></html>`;
}

function readCallback(url) {
  const secondFactor = url.searchParams.get("second_factor") === "1";
  if (secondFactor) {
    return {
      success: false,
      secondFactor: true,
      tempToken: url.searchParams.get("temp_token"),
      factors: url.searchParams.get("second_factors"),
    };
  }
  if (url.searchParams.get("success") === "true") {
    return { success: true, token: url.searchParams.get("token") };
  }
  return {
    success: false,
    error: url.searchParams.get("error") || "Authentication failed",
  };
}

let current = null;

/**
 * Waits for the identity provider to send the browser back to
 * http://localhost:<port>/oidc-callback. Listens on 127.0.0.1 and ::1, since
 * a browser may send localhost to either one. A new login stops the one
 * before it. Resolves once with the result.
 */
function waitForExternalLogin({
  http = require("http"),
  port,
  openBrowser,
  timeoutMs = TIMEOUT_MS,
  graceMs = GRACE_MS,
  log = () => {},
}) {
  if (current) current.cancel("Another sign-in started");

  return new Promise((resolve) => {
    const servers = [];
    let settled = false;
    let resultTitle = null;
    let closeTimer = null;

    const closeAll = () => {
      for (const server of servers) {
        try {
          server.close();
        } catch {
          // already closed
        }
      }
    };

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

    const handle = (req, res) => {
      const url = new URL(req.url || "/", `http://localhost:${port}`);
      if (url.pathname !== CALLBACK_PATH) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      if (settled) {
        res.end(resultPage(resultTitle));
        return;
      }
      const result = readCallback(url);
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
  waitForExternalLogin,
  CALLBACK_PATH,
};
