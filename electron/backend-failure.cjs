// The embedded backend is a forked child process, so the only evidence the
// main process gets when it dies is whatever it wrote to stderr on the way
// out. A port conflict is by far the most common cause (a leftover backend
// from a hard-killed session, a Termix container bound to the same ports,
// or an unrelated service on 30001) and it is also the only one the user
// can actually act on, so it is classified separately from a generic crash
// and reported with the port that was taken.
//
// Every exit reaching here is a failure. Whether the child exited 0, was
// killed by a signal, or crashed makes no difference to the renderer: the
// backend process is gone, nothing restarts it, and retrying can never
// succeed. Only stopBackendServer() knows a shutdown was intentional, and
// it guards this call rather than encoding that verdict here -- an exit
// code cannot distinguish "we asked for this" from "something else killed
// it", and treating a clean-looking exit as benign would leave the
// renderer waiting forever, which is the failure this classification
// exists to prevent.

/** @param {string} stderr */
function parseConflictingPort(stderr) {
  // Node's EADDRINUSE error prints the port twice: once inside the message
  // ("address already in use :::30001") and once as a numeric `port` field
  // on the error object. Either is enough, but stderr arrives in chunks and
  // the tail can be cut off, so both are tried.
  const fromErrorField = stderr.match(/\bport:\s*(\d{1,5})\b/);
  if (fromErrorField) return Number(fromErrorField[1]);

  const fromMessage = stderr.match(/address already in use\s+\S*?:(\d{1,5})\b/);
  if (fromMessage) return Number(fromMessage[1]);

  return null;
}

// Part of TOO_OLD_DATABASE_ERROR in src/backend/database/db/upgrade-guard.ts.
const OLD_DATABASE_MARKER = "is from a Termix version older than 26.10";

// A native module built for another Electron, usually a portable app
// unpacked over an older copy.
const NATIVE_MODULE_MARKERS = [
  "was compiled against a different Node.js version",
  "NODE_MODULE_VERSION",
];

/**
 * Classifies why the embedded backend process ended, from the tail of its
 * stderr. Always returns a failure, see the note at the top.
 * @returns {import("./types").BackendFailure}
 */
function classifyBackendFailure(stderr = "", output = stderr) {
  const lines = failureLines(output);
  if (stderr.includes(OLD_DATABASE_MARKER)) {
    return { reason: "old-database", port: null, lines };
  }
  if (stderr.includes("EADDRINUSE")) {
    return { reason: "port-in-use", port: parseConflictingPort(stderr), lines };
  }
  if (NATIVE_MODULE_MARKERS.some((marker) => output.includes(marker))) {
    return { reason: "native-module", port: null, lines };
  }

  return { reason: "crashed", port: null, lines };
}

const MAX_LINES = 15;
const MAX_LINE_LENGTH = 300;

/** @type {[RegExp, string][]} */
const SECRET_PATTERNS = [
  [/\btmx_[A-Za-z0-9]+/g, "tmx_[hidden]"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [hidden]"],
  [/\b(jwt|token|password|passphrase|secret|key)=[^\s;&]+/gi, "$1=[hidden]"],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[hidden]"],
];

/**
 * The last lines the backend wrote before it stopped, safe to show on the
 * failure screen: secrets and the user's home folder are taken out.
 */
function failureLines(output = "", home = require("os").homedir()) {
  const lines = String(output)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim());
  return lines.slice(-MAX_LINES).map((line) => {
    let clean = line;
    if (home) clean = clean.split(home).join("~");
    for (const [pattern, replacement] of SECRET_PATTERNS) {
      clean = clean.replace(pattern, replacement);
    }
    return clean.length > MAX_LINE_LENGTH
      ? `${clean.slice(0, MAX_LINE_LENGTH)}...`
      : clean;
  });
}

module.exports = { classifyBackendFailure, failureLines };
