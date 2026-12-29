// The login cookies of Termix servers the page talks to. They are kept here,
// sealed with the OS's protected storage, and put on each request, since the
// page's own origin can't hold them. Without protected storage nothing is
// written to disk.

const fs = require("fs");
const { errorMessage } = require("./error-text.cjs");

const COOKIE = "jwt";
// Over HTTPS the server names it __Host-jwt; it reads either name.
const SECURE_COOKIE = "__Host-jwt";
const WEBSOCKET_TO_HTTP = new Map([
  ["ws:", "http:"],
  ["wss:", "https:"],
]);

/**
 * The http(s) address a request goes to; a WebSocket counts as its page.
 * @param {string} url
 */
function cookieTarget(url) {
  try {
    const parsed = new URL(url);
    return {
      protocol: WEBSOCKET_TO_HTTP.get(parsed.protocol) ?? parsed.protocol,
      host: parsed.host,
    };
  } catch {
    return null;
  }
}

/** @param {string} header */
function parseSetCookie(header) {
  const [pair, ...attributes] = header.split(";");
  const separator = pair.indexOf("=");
  if (separator <= 0) return null;

  const parsed = {
    name: pair.slice(0, separator).trim(),
    value: pair.slice(separator + 1).trim(),
    path: "/",
    /** @type {number | null} */
    maxAge: null,
    /** @type {number | null} */
    expires: null,
  };
  for (const attribute of attributes) {
    const [rawName, ...rest] = attribute.trim().split("=");
    const name = rawName.toLowerCase();
    const value = rest.join("=");
    if (!value) continue;
    if (name === "path") {
      parsed.path = value;
    } else if (name === "max-age") {
      const maxAge = Number(value);
      parsed.maxAge = Number.isFinite(maxAge) ? maxAge : null;
    } else if (name === "expires") {
      const expires = Date.parse(value);
      parsed.expires = Number.isFinite(expires) ? expires : null;
    }
  }
  return parsed;
}

/** @param {import("./types").LoginCookie} cookie */
function isExpired(cookie) {
  return cookie.expiresAt !== null && cookie.expiresAt <= Date.now();
}

/**
 * @param {{
 *   file: string,
 *   safeStorage: Pick<import("electron").SafeStorage, "isEncryptionAvailable" | "encryptString" | "decryptString">,
 *   log: import("./types").Log,
 * }} deps
 */
function createLoginCookies({ file, safeStorage, log }) {
  /** @type {Map<string, import("./types").LoginCookie>} */
  const cookies = new Map();
  /** @param {string} origin */
  const keyFor = (origin) => `${origin}|${COOKIE}`;

  function canSeal() {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  function save() {
    try {
      if (!canSeal()) {
        fs.rmSync(file, { force: true });
        return;
      }
      const records = [];
      for (const [key, cookie] of cookies) {
        if (isExpired(cookie)) {
          cookies.delete(key);
          continue;
        }
        records.push({
          key,
          ...cookie,
          encrypted: true,
          value: safeStorage.encryptString(cookie.value).toString("base64"),
        });
      }
      fs.writeFileSync(file, JSON.stringify({ version: 1, records }, null, 2));
    } catch (error) {
      log("Failed to persist Electron auth cookies:", errorMessage(error));
    }
  }

  /** @param {{ encrypted?: unknown, value?: unknown }} record */
  function unseal(record) {
    if (!record.encrypted || typeof record.value !== "string") return null;
    try {
      return safeStorage.decryptString(Buffer.from(record.value, "base64"));
    } catch (error) {
      log(
        "Failed to decrypt persisted Electron auth cookie:",
        errorMessage(error),
      );
      return null;
    }
  }

  function load() {
    cookies.clear();
    try {
      if (canSeal() && fs.existsSync(file)) {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        for (const record of Array.isArray(data?.records) ? data.records : []) {
          if (
            typeof record?.key !== "string" ||
            typeof record.name !== "string" ||
            typeof record.origin !== "string"
          ) {
            continue;
          }
          const value = unseal(record);
          if (!value) continue;
          const cookie = {
            name: record.name,
            value,
            origin: record.origin,
            path: typeof record.path === "string" ? record.path : "/",
            expiresAt: Number.isFinite(record.expiresAt)
              ? record.expiresAt
              : null,
          };
          if (!isExpired(cookie)) cookies.set(record.key, cookie);
        }
        save();
      } else if (!canSeal()) {
        fs.rmSync(file, { force: true });
      }
    } catch (error) {
      log(
        "Failed to load persisted Electron auth cookies:",
        errorMessage(error),
      );
    }
  }

  function clear() {
    cookies.clear();
    try {
      fs.rmSync(file, { force: true });
    } catch (error) {
      log(
        "Failed to clear persisted Electron auth cookies:",
        errorMessage(error),
      );
    }
  }

  /**
   * Notes the login cookie in a Set-Cookie header.
   * @param {string} url
   * @param {string} header
   */
  function remember(url, header) {
    const target = cookieTarget(url);
    const cookie = parseSetCookie(header);
    if (!target || !cookie) return;
    if (cookie.name !== COOKIE && cookie.name !== SECURE_COOKIE) return;

    const origin = `${target.protocol}//${target.host}`;
    const expired =
      cookie.maxAge === 0 ||
      (cookie.expires !== null && cookie.expires <= Date.now());
    if (expired || !cookie.value) {
      cookies.delete(keyFor(origin));
    } else {
      cookies.set(keyFor(origin), {
        name: COOKIE,
        value: cookie.value,
        origin,
        path: cookie.path,
        expiresAt:
          cookie.maxAge !== null
            ? Date.now() + cookie.maxAge * 1000
            : cookie.expires,
      });
    }
    save();
  }

  /**
   * The login for a request. An https address also gets the one its http
   * address set.
   * @param {string} url
   */
  function find(url) {
    const target = cookieTarget(url);
    if (!target) return null;
    const protocols =
      target.protocol === "https:" ? ["https:", "http:"] : [target.protocol];
    for (const protocol of protocols) {
      const cookie = cookies.get(keyFor(`${protocol}//${target.host}`));
      if (cookie && !isExpired(cookie)) return cookie;
    }
    return null;
  }

  return { load, clear, remember, find };
}

/** @param {import("electron").Cookie} cookie */
function cookieRemovalUrl(cookie) {
  const domain = cookie.domain?.replace(/^\./, "") || "localhost";
  return `${cookie.secure ? "https" : "http"}://${domain}${cookie.path || "/"}`;
}

/**
 * Removes the login cookies Chromium kept from the last run; the ones to use
 * come from the sealed file.
 * @param {Iterable<import("electron").Session>} sessions
 * @param {import("./types").Log} log
 */
async function removeStoredLoginCookies(sessions, log) {
  for (const { cookies } of new Set(sessions)) {
    try {
      const stored = [
        ...(await cookies.get({ name: COOKIE })),
        ...(await cookies.get({ name: SECURE_COOKIE })),
      ];
      await Promise.all(
        stored.map((cookie) =>
          cookies.remove(cookieRemovalUrl(cookie), cookie.name),
        ),
      );
      if (stored.length > 0) {
        log("Cleared Electron JWT cookies from cookie store", {
          count: stored.length,
        });
      }
    } catch (error) {
      log("Failed to clear Electron JWT cookies:", errorMessage(error));
    }
  }
}

module.exports = {
  createLoginCookies,
  cookieRemovalUrl,
  removeStoredLoginCookies,
};
