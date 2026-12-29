// What main changes on the page's requests and the answers to them: the login
// kept for each server, the linked server's own headers, and frame headers.

const { isLocalBackendUrl } = require("./local-backend.cjs");
const {
  shouldRelax,
  relaxFrameHeaders,
  allowLinkedPluginSockets,
} = require("./frame-headers.cjs");
const linkedServer = require("./linked-server.cjs");

/**
 * @param {Record<string, unknown>} headers
 * @param {string} name
 */
function headerName(headers, name) {
  return Object.keys(headers).find(
    (key) => key.toLowerCase() === name.toLowerCase(),
  );
}

/**
 * Adds a cookie to a request, in place of one with the same name.
 * @param {Record<string, string>} headers
 * @param {string} name
 * @param {string} value
 */
function setCookie(headers, name, value) {
  const header = headerName(headers, "Cookie") ?? "Cookie";
  const others = String(headers[header] || "")
    .split(";")
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie && !cookie.startsWith(`${name}=`));
  headers[header] = [...others, `${name}=${value}`].join("; ");
}

/**
 * The page's origin is not the server's, so a cookie only comes back when it
 * is SameSite=None.
 * @param {string} cookie
 * @param {string} url
 */
function crossSiteCookie(cookie, url) {
  let changed = cookie.replace(
    /;\s*SameSite=(Strict|Lax)/gi,
    "; SameSite=None",
  );
  if (!/;\s*samesite=/i.test(changed)) changed += "; SameSite=None";
  if (!changed.includes("Secure") && url.startsWith("https")) {
    changed += "; Secure";
  }
  return changed;
}

/**
 * A server's page asking to install its service worker. The worker would then
 * fetch the framed sign in page itself, and Electron doesn't tell that from
 * any other request, so its frame headers would stay and the page be blank.
 * @param {Record<string, string>} headers
 */
function isWorkerInstall(headers) {
  const name = headerName(headers, "Service-Worker");
  return !!name && headers[name] === "script";
}

/**
 * @param {{
 *   state: Pick<import("./types").AppState, "backendPort">,
 *   loginCookies: Pick<import("./types").LoginCookies, "find" | "remember">,
 *   launchSecret: string,
 *   userAgent: string,
 *   isDev: boolean,
 * }} deps
 */
function createRequestHeaders({
  state,
  loginCookies,
  launchSecret,
  userAgent,
  isDev,
}) {
  /** @param {Pick<import("electron").OnBeforeSendHeadersListenerDetails, "url" | "method" | "requestHeaders">} details */
  function forRequest({ url, method, requestHeaders }) {
    requestHeaders["X-Electron-App"] = "true";
    // Only the local backend gets the launch secret, never a linked server.
    if (isLocalBackendUrl(url, state.backendPort)) {
      requestHeaders["X-Termix-Launch"] = launchSecret;
    }
    requestHeaders["User-Agent"] = userAgent;

    // YouTube refuses embeds without a Referer.
    if (
      url.startsWith("https://www.youtube-nocookie.com/embed/") &&
      !requestHeaders.Referer
    ) {
      requestHeaders.Referer = "https://termix.site/";
    }

    // A linked frame token or host id request carries its own session as
    // the jwt, never a login remembered for that server (linked-server.cjs).
    const login =
      linkedServer.ownLoginFor(method, url, requestHeaders) ||
      loginCookies.find(url)?.value;
    if (login) setCookie(requestHeaders, "jwt", login);

    return linkedServer.applyLinkHeaders(url, requestHeaders);
  }

  /** @param {Pick<import("electron").OnHeadersReceivedListenerDetails, "url" | "responseHeaders" | "resourceType">} details */
  function forResponse(details) {
    const { url, responseHeaders: headers } = details;
    if (!headers) return headers;

    const localOrigins = [
      `http://127.0.0.1:${state.backendPort}`,
      `http://localhost:${state.backendPort}`,
    ];
    const linked = linkedServer.getLinkedServer();
    // A proxy can replace Termix's own frame headers, so the server being
    // signed in to is named too.
    const serverOrigins = [...localOrigins];
    for (const origin of [linked?.origin, linkedServer.getSignInOrigin()]) {
      if (origin) serverOrigins.push(origin);
    }
    if (shouldRelax(details, { dev: isDev, serverOrigins })) {
      relaxFrameHeaders(headers);
    }
    allowLinkedPluginSockets(url, headers, {
      localOrigins,
      linkedServerUrl: linked?.serverUrl,
    });

    const name = headerName(headers, "Set-Cookie");
    if (name) {
      const cookies = [headers[name]].flat();
      for (const cookie of cookies) loginCookies.remember(url, cookie);
      headers[name] = cookies.map((cookie) => crossSiteCookie(cookie, url));
    }
    return headers;
  }

  return {
    forRequest,
    forResponse,
    /** @param {import("electron").Session} session */
    attach({ webRequest }) {
      webRequest.onBeforeSendHeaders((details, callback) =>
        callback(
          isWorkerInstall(details.requestHeaders)
            ? { cancel: true }
            : { requestHeaders: forRequest(details) },
        ),
      );
      webRequest.onHeadersReceived((details, callback) =>
        callback({ responseHeaders: forResponse(details) }),
      );
    },
  };
}

module.exports = { createRequestHeaders };
