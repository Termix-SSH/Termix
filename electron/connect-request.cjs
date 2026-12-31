// ssh://, rdp:// and vnc:// links and .rdp files. Anyone can hand these to
// the app, so main reads them strictly and the page only shows the result and
// asks. Anything unexpected refuses the whole link or file.

const fs = require("fs");
const net = require("net");
const path = require("path");
const { domainToASCII, fileURLToPath } = require("url");

const LINK_SCHEMES = /** @type {const} */ (["ssh", "rdp", "vnc"]);
const MAX_LINK = 512;
const MAX_FILE = 64 * 1024;
const MAX_TEXT = 1024;

const LINK =
  /^(ssh|rdp|vnc):\/\/(?:([^\s:@/?#;\\[\]]+)(?::([^\s@/?#\\[\]]*))?@)?(\[[0-9a-f:.]+\]|[^\s:@/?#;%\\[\]]+)(?::(\d{1,5}))?\/?(?:\?audiomode=([012]))?$/i;
const LINK_USER = /^[\p{L}\p{N}_.][\p{L}\p{N}_.+$@\\ -]{0,254}$/u;
const HOST_NAME =
  /^(?!-)[a-z0-9_-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9_-]{1,63}(?<!-))*\.?$/;
// Control characters and the invisible ones that turn text around.
const HIDDEN = /[\p{C}\p{Zl}\p{Zp}]/u;

/**
 * The address as it will be dialed. A look-alike name shows as xn--.
 * @param {string} raw
 */
function cleanHost(raw) {
  const bare = /^\[(.*)\]$/.exec(raw)?.[1];
  if (bare !== undefined) return net.isIPv6(bare) ? bare.toLowerCase() : null;
  if (net.isIPv6(raw)) return raw.toLowerCase();
  if (raw.length > 253 || HIDDEN.test(raw) || raw.startsWith("-")) return null;
  const host = domainToASCII(raw);
  return host && host.length <= 253 && HOST_NAME.test(host) ? host : null;
}

/** @param {string | undefined} raw */
function cleanPort(raw) {
  if (!raw) return undefined;
  const port = /^\d{1,5}$/.test(raw) ? Number(raw) : 0;
  return port >= 1 && port <= 65535 ? port : null;
}

/** @param {string} raw */
function decode(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * The scheme when `raw` looks like one of our links, good or bad.
 * @param {unknown} raw
 */
function linkScheme(raw) {
  if (typeof raw !== "string") return null;
  const scheme = /^\s*([a-z]+):/i.exec(raw)?.[1].toLowerCase();
  return LINK_SCHEMES.find((known) => known === scheme) ?? null;
}

/**
 * scheme://[user@]host[:port], and where the sound of an RDP one plays as
 * ?audiomode= with the number a file has. A password is dropped here,
 * only the fact that there was one goes on.
 * @param {unknown} raw
 * @returns {import("./types").ConnectRequest | null}
 */
function parseConnectLink(raw) {
  if (typeof raw !== "string" || raw.length > MAX_LINK) return null;
  const match = LINK.exec(raw);
  if (!match) return null;
  const [, scheme, rawUser, password, rawHost, rawPort, audio] = match;
  const host = cleanHost(rawHost);
  const port = cleanPort(rawPort);
  const user = rawUser === undefined ? "" : decode(rawUser);
  if (!host || port === null || user === null) return null;
  if (user && !LINK_USER.test(user)) return null;
  const login = splitUser(user);
  const protocol = LINK_SCHEMES.find((known) => known === scheme.toLowerCase());
  if (!protocol || (audio && protocol !== "rdp")) return null;
  return {
    protocol,
    from: "link",
    host,
    ...(port ? { port } : {}),
    // Only Windows logins carry a domain in front.
    ...(protocol === "rdp" ? login : user ? { username: user } : {}),
    ...readSound(audio),
    ...(password !== undefined ? { hadPassword: true } : {}),
  };
}

/** By audiomode in .rdp files, see src/types/rdp-sound.ts. */
const SOUNDS = /** @type {const} */ (["here", "server", "off"]);

/** @param {string | undefined} mode */
function readSound(mode) {
  const sound = mode ? SOUNDS[Number(mode)] : undefined;
  return sound ? { sound } : {};
}

/** @param {string} user */
function splitUser(user) {
  const match = /^([^\\]+)\\([^\\]+)$/.exec(user);
  if (match) return { username: match[2], domain: match[1] };
  return user ? { username: user } : {};
}

// The keys read from a .rdp file, and whether they hold text or a number.
/** @type {Record<string, "s" | "i">} */
const FILE_KEYS = {
  "full address": "s",
  "alternate full address": "s",
  "server port": "i",
  username: "s",
  domain: "s",
  gatewayhostname: "s",
  gatewayusagemethod: "i",
  remoteapplicationmode: "i",
  remoteapplicationprogram: "s",
  remoteapplicationcmdline: "s",
  "alternate shell": "s",
  loadbalanceinfo: "s",
  redirectclipboard: "i",
  drivestoredirect: "s",
  redirectdrives: "i",
  redirectprinters: "i",
  audiomode: "i",
};

/**
 * mstsc writes UTF-16 with a mark, other tools write UTF-8.
 * @param {Buffer} bytes
 */
function decodeFile(bytes) {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  try {
    const text = new TextDecoder(utf16 ? "utf-16le" : "utf-8", {
      fatal: true,
    }).decode(bytes);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}

/**
 * The known keys of a .rdp file. Null when one of them has the wrong type,
 * is said twice with two values, or holds hidden characters.
 * @param {string} text
 */
function readKeys(text) {
  /** @type {Map<string, string>} */
  const keys = new Map();
  let hadPassword = false;
  for (const line of text.split(/\r\n|\n|\r/)) {
    const match = /^([^:]{1,64}):([a-z]):(.*)$/i.exec(line);
    if (!match) continue;
    const key = match[1].trim().toLowerCase();
    if (/^(?:gateway)?password\b/.test(key)) hadPassword ||= !!match[3].trim();
    if (!Object.hasOwn(FILE_KEYS, key)) continue;
    const type = FILE_KEYS[key];
    const value = match[3].trim();
    if (match[2].toLowerCase() !== type) return null;
    if (value.length > MAX_TEXT || HIDDEN.test(value)) return null;
    if (type === "i" && value && !/^-?\d{1,10}$/.test(value)) return null;
    if (keys.has(key) && keys.get(key) !== value) return null;
    keys.set(key, value);
  }
  return { keys, hadPassword };
}

/**
 * "host", "host:port", "[v6]:port" or a bare IPv6 address.
 * @param {string} text
 */
function cleanTarget(text) {
  const match = net.isIPv6(text)
    ? [text, text]
    : /^(\[[^\]]+\]|[^:[\]]+)(?::(\d+))?$/.exec(text);
  const host = match && cleanHost(match[1]);
  const port = cleanPort(match?.[2]);
  return host && port !== null ? { host, port } : null;
}

/**
 * A name to show, never a path.
 * @param {string} file
 */
function shownName(file) {
  const name = file.split(/[\\/]/).pop() ?? "";
  return name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").slice(0, 100);
}

/**
 * The gateway a file asks for. Undefined for none, null for a bad address.
 * @param {(key: string) => string} get
 */
function readGateway(get) {
  // 1 is always, 2 is when the computer can't be reached directly.
  const used = ["1", "2"].includes(get("gatewayusagemethod"));
  const address = get("gatewayhostname");
  return used && address ? cleanTarget(address) : undefined;
}

/**
 * The single app a file starts, or the shell it runs in place of the desktop.
 * @param {(key: string) => string} get
 */
function readProgram(get) {
  if (get("remoteapplicationmode") !== "1") {
    const shell = get("alternate shell");
    return shell ? { shell } : {};
  }
  const program = get("remoteapplicationprogram");
  const programArgs = get("remoteapplicationcmdline");
  if (!program) return {};
  return { program, ...(programArgs ? { programArgs } : {}) };
}

/**
 * @param {Buffer} bytes
 * @param {string} name
 * @returns {import("./types").ConnectRequest | null}
 */
function parseRdpFile(bytes, name) {
  if (bytes.length > MAX_FILE) return null;
  const text = decodeFile(bytes);
  const read = text === null ? null : readKeys(text);
  if (!read) return null;
  /** @param {string} key */
  const get = (key) => read.keys.get(key) ?? "";
  const target = cleanTarget(
    get("full address") || get("alternate full address"),
  );
  if (!target) return null;
  const port = target.port ?? cleanPort(get("server port"));
  if (port === null) return null;
  const login = splitUser(get("username"));
  if (login.username?.startsWith("-")) return null;
  const domain = login.domain || get("domain");

  const gateway = readGateway(get);
  if (gateway === null) return null;

  const loadBalance = get("loadbalanceinfo");
  const drives = get("drivestoredirect") || get("redirectdrives") === "1";
  return {
    protocol: "rdp",
    from: "file",
    fileName: shownName(name),
    host: target.host,
    ...(port ? { port } : {}),
    ...(login.username ? { username: login.username } : {}),
    ...(domain ? { domain } : {}),
    ...(gateway
      ? { gatewayHost: gateway.host, gatewayPort: gateway.port }
      : {}),
    ...readProgram(get),
    ...(loadBalance ? { loadBalance } : {}),
    ...readSound(get("audiomode")),
    wants: {
      // On when the file says nothing, as in Windows.
      clipboard: get("redirectclipboard") !== "0",
      drives: !!drives,
      printers: get("redirectprinters") === "1",
    },
    ...(read.hadPassword ? { hadPassword: true } : {}),
  };
}

/**
 * The path when an argument names a .rdp file, as a path or a file:// link.
 * @param {unknown} arg
 * @param {string} [folder] Where a relative path starts.
 */
function rdpPath(arg, folder) {
  if (typeof arg !== "string" || arg.startsWith("-")) return null;
  if (!/\.rdp$/i.test(arg) || arg.length > 4096) return null;
  if (/^file:/i.test(arg)) {
    try {
      // One with a host would reach out to another computer.
      return new URL(arg).host ? null : fileURLToPath(arg);
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]+:/i.test(arg)) return null;
  return path.resolve(folder || process.cwd(), arg);
}

/**
 * @param {string} file
 * @returns {import("./types").ConnectRequest | null}
 */
function readRdpFile(file) {
  let handle;
  try {
    // A pipe would block on open, so look first.
    if (!fs.statSync(file).isFile()) return null;
    handle = fs.openSync(file, "r");
    if (!fs.fstatSync(handle).isFile()) return null;
    // One byte more than allowed shows a file that is too big.
    const bytes = Buffer.alloc(MAX_FILE + 1);
    const size = fs.readSync(handle, bytes, 0, bytes.length, 0);
    return parseRdpFile(bytes.subarray(0, size), file);
  } catch {
    return null;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

module.exports = {
  LINK_SCHEMES,
  linkScheme,
  parseConnectLink,
  parseRdpFile,
  rdpPath,
  readRdpFile,
};
