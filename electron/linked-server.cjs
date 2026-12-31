// The server this desktop is linked to, as the embedded backend reports it.
// The backend owns the link (and its secrets); main only keeps what it needs
// to reach that one origin: the proxy headers and basic auth a reverse proxy
// in front of it wants, whether its certificate may be self-signed, and the
// session for requests main makes itself (C2S tunnels).

/**
 * @typedef {object} LinkedServer
 * @property {string} origin
 * @property {string} serverUrl
 * @property {{ name: string, value: string }[]} headers
 * @property {{ username: string, password?: string } | null} basicAuth
 * @property {boolean} allowInvalidCertificate
 */

/** @type {LinkedServer | null} */
let linked = null;

/** @type {Record<string, string>} */
const WEBSOCKET_TO_HTTP = { "ws:": "http:", "wss:": "https:" };

/**
 * A WebSocket to the linked server (wss://host/...) counts as the link's
 * https://host origin, so its upgrade carries the proxy headers too.
 * @param {string} url
 */
function getOrigin(url) {
  try {
    const parsed = new URL(url);
    const httpProtocol = WEBSOCKET_TO_HTTP[parsed.protocol];
    if (httpProtocol) parsed.protocol = httpProtocol;
    return parsed.origin;
  } catch {
    return null;
  }
}

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;

/**
 * Only http(s) origins, written the way URL writes them.
 * @param {unknown} value
 */
function cleanOrigin(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} headers
 * @returns {{ name: string, value: string }[]}
 */
function cleanHeaders(headers) {
  if (!Array.isArray(headers)) return [];
  return headers
    .filter(
      (h) =>
        h &&
        typeof h.name === "string" &&
        typeof h.value === "string" &&
        HEADER_NAME.test(h.name) &&
        !/[\r\n\0]/.test(h.value) &&
        h.value.length <= 8192,
    )
    .slice(0, 32)
    .map((h) => ({ name: h.name, value: h.value }));
}

/** @param {any} config what the backend reports, null for no link */
function setLinkedServer(config) {
  const origin = config && config.origin ? cleanOrigin(config.origin) : null;
  if (!origin) {
    linked = null;
    return;
  }
  linked = {
    origin,
    serverUrl: config.serverUrl || config.origin,
    headers: cleanHeaders(config.headers),
    basicAuth:
      config.basicAuth && config.basicAuth.username ? config.basicAuth : null,
    allowInvalidCertificate: !!config.allowInvalidCertificate,
  };
}

function getLinkedServer() {
  return linked;
}

/**
 * The server the sign in panel is showing, before there is a link.
 * @type {string | null}
 */
let signInOrigin = null;

/** @param {string | null} url null when the panel closes */
function setSignInServer(url) {
  signInOrigin = url ? cleanOrigin(url) : null;
}

function getSignInOrigin() {
  return signInOrigin;
}

/** @param {string} url */
function isLinkedOrigin(url) {
  return !!linked && getOrigin(url) === linked.origin;
}

/** @param {{ username: string, password?: string }} basicAuth */
function basicAuthValue(basicAuth) {
  return `Basic ${Buffer.from(
    `${basicAuth.username}:${basicAuth.password || ""}`,
  ).toString("base64")}`;
}

/**
 * Adds the link's proxy headers to a request bound for the linked origin.
 * With basic auth in front, Authorization belongs to the proxy, so a Termix
 * bearer token moves into the jwt cookie, which Termix reads first.
 * @param {string} url
 * @param {Record<string, string>} headers
 */
function applyLinkHeaders(url, headers) {
  if (!linked || !isLinkedOrigin(url)) return headers;
  const out = { ...headers };
  for (const header of linked.headers) {
    if (!header || !header.name || !header.value) continue;
    // A proxy's cookie joins the request's own cookies, never replaces them.
    if (header.name.toLowerCase() === "cookie") {
      const cookieKey =
        Object.keys(out).find((key) => key.toLowerCase() === "cookie") ||
        "Cookie";
      out[cookieKey] = out[cookieKey]
        ? `${out[cookieKey]}; ${header.value}`
        : header.value;
      continue;
    }
    out[header.name] = header.value;
  }
  if (linked.basicAuth) {
    const authKey = Object.keys(out).find(
      (key) => key.toLowerCase() === "authorization",
    );
    const current = authKey ? String(out[authKey]) : "";
    if (authKey) delete out[authKey];
    const bearer = current.match(/^Bearer\s+(.+)$/i);
    if (bearer) {
      const cookieKey =
        Object.keys(out).find((key) => key.toLowerCase() === "cookie") ||
        "Cookie";
      const existing = out[cookieKey] ? `${out[cookieKey]}; ` : "";
      out[cookieKey] = `${existing}jwt=${bearer[1]}`;
    }
    out.Authorization = basicAuthValue(linked.basicAuth);
  }
  return out;
}

// The Termix session a request for plugin frame tokens on the linked server
// brings as its Bearer token, or null for any other request. Termix reads a
// jwt cookie before the Bearer token, and a proxy header may take over
// Authorization, so main sends this session as the jwt cookie instead of a
// login cookie it remembers for that server (another account, or another
// login of the same one): the token must belong to the session the request
// names. Only POST <linked server, with its base path>/plugins/frame-tokens
// and the host id lookup, GET <linked server>/sync/v2/hosts/<sync id>.
/**
 * @param {string} method
 * @param {string} url
 * @param {Record<string, string>} headers
 */
function ownLoginFor(method, url, headers) {
  const verb = String(method).toUpperCase();
  if (!linked || (verb !== "POST" && verb !== "GET")) return null;
  if (!isLinkedOrigin(url)) return null;
  let pathname;
  let base;
  try {
    pathname = new URL(url).pathname;
    base = new URL(linked.serverUrl).pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
  const hostsPrefix = base + "/sync/v2/hosts/";
  const own =
    verb === "POST"
      ? pathname === `${base}/plugins/frame-tokens`
      : pathname.startsWith(hostsPrefix) &&
        /^[^/]+$/.test(pathname.slice(hostsPrefix.length));
  if (!own) return null;
  const key = Object.keys(headers || {}).find(
    (name) => name.toLowerCase() === "authorization",
  );
  const bearer = key && String(headers[key]).match(/^Bearer\s+([^\s;,]+)$/i);
  return bearer ? bearer[1] : null;
}

/**
 * Answers a basic auth challenge from the linked origin's proxy.
 * @param {{ isProxy?: boolean } | undefined} authInfo
 * @param {string} url
 */
function answerLogin(authInfo, url) {
  if (!linked || !linked.basicAuth) return null;
  if (authInfo && authInfo.isProxy) return null;
  if (!isLinkedOrigin(url)) return null;
  return linked.basicAuth;
}

module.exports = {
  setLinkedServer,
  getLinkedServer,
  setSignInServer,
  getSignInOrigin,
  isLinkedOrigin,
  applyLinkHeaders,
  ownLoginFor,
  answerLogin,
};
