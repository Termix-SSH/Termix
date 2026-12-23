// termix:// links, --host arguments, and the ssh, rdp and vnc links and .rdp
// files people open with Termix. Main checks their shape and hands them on;
// the renderer decides what they mean and asks before it connects.

const {
  linkScheme,
  parseConnectLink,
  rdpPath,
  readRdpFile,
} = require("./connect-request.cjs");

const SCHEME = "termix";
const MAX_LENGTH = 2048;

/**
 * The link as a string when it is a termix:// link of a sane shape, or null.
 * @param {unknown} raw
 */
function parseLink(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > MAX_LENGTH) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== `${SCHEME}:`) return null;
  if (url.username || url.password) return null;
  return url.toString();
}

/**
 * One link the system handed over. Links of a kind that is turned off only
 * say so, whatever is in them.
 * @param {unknown} raw
 * @param {import("./types").LinkOptions} options
 * @returns {import("./types").LinkItem | null}
 */
function itemFromLink(raw, { opens = () => false } = {}) {
  const scheme = linkScheme(raw);
  if (scheme) {
    if (!opens(scheme)) return { off: scheme };
    const connect = parseConnectLink(raw);
    return connect ? { connect } : { refused: "link" };
  }
  const url = parseLink(raw);
  return url ? { url, source: "os-scheme" } : null;
}

/**
 * @param {string} file
 * @returns {import("./types").LinkItem}
 */
function itemFromFile(file) {
  const connect = readRdpFile(file);
  return connect ? { connect } : { refused: "file" };
}

/**
 * What a command line opens: a link (what Windows and Linux pass when one
 * opens the app), a .rdp file, or --host=<id> from a shortcut, which is
 * turned into termix://host/<id>. A browser can only send the first kind,
 * so only --host counts as typed on this computer.
 * @param {unknown} argv
 * @param {import("./types").LinkOptions & { folder?: string }} [options]
 * @returns {import("./types").LinkItem[]}
 */
function linksFromArgv(argv, options = {}) {
  /** @type {import("./types").LinkItem[]} */
  const links = [];
  for (const arg of Array.isArray(argv) ? argv : []) {
    if (typeof arg !== "string") continue;
    const host = /^--host=(\d{1,9})$/.exec(arg);
    if (host) {
      links.push({
        url: `${SCHEME}://host/${host[1]}`,
        source: "command-line",
      });
      continue;
    }
    const file = rdpPath(arg, options.folder);
    const item = file ? itemFromFile(file) : itemFromLink(arg, options);
    if (item) links.push(item);
  }
  return links;
}

/**
 * Holds links until the window is ready, then sends each one. `send` posts
 * to the renderer; a link that arrives before it is up waits in the queue.
 */
function createLinkQueue() {
  /** @type {import("./types").LinkItem[]} */
  const pending = [];
  /** @type {((link: import("./types").LinkItem) => void) | null} */
  let send = null;
  let holding = false;
  return {
    /** @param {import("./types").LinkItem | null} link */
    push(link) {
      if (!link) return;
      if (send && !holding) send(link);
      else if (pending.length < 20) pending.push(link);
    },
    /** The renderer asks once it listens; it gets what came before. */
    take() {
      return pending.splice(0, pending.length);
    },
    /** @param {(link: import("./types").LinkItem) => void} next */
    attach(next) {
      send = next;
    },
    detach() {
      send = null;
    },
    /** While the app is locked, links wait. */
    hold() {
      holding = true;
    },
    release() {
      holding = false;
      if (send) for (const link of pending.splice(0)) send(link);
    },
  };
}

module.exports = {
  SCHEME,
  parseLink,
  itemFromLink,
  itemFromFile,
  linksFromArgv,
  createLinkQueue,
};
