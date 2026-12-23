// Starts Windows Remote Desktop for an address, without a .rdp file. Windows
// shows an unknown publisher warning for every unsigned file, not for this.

const path = require("path");

/**
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 */
function numberIn(value, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error("Bad Remote Desktop option");
  }
  return number;
}

/**
 * The command line for mstsc. Every value is checked here, whoever asks.
 * @param {any} payload
 * @returns {string[]}
 */
function mstscArgs(payload) {
  const host = payload?.host;
  // Names, IPv4 and IPv6 only, so nothing can read as another option.
  if (
    typeof host !== "string" ||
    host.length > 253 ||
    !/^[\p{L}\p{N}_][\p{L}\p{N}_.%-]*$|^[0-9a-f:.]*:[0-9a-f:.]*(%[\w.-]+)?$/iu.test(
      host,
    )
  ) {
    throw new Error("Bad Remote Desktop address");
  }
  const port = numberIn(payload.port, 1, 65535);
  const args = [`/v:${host.includes(":") ? `[${host}]` : host}:${port}`];
  // Asks for the login. The password never goes on a command line.
  args.push("/prompt");
  if (payload.console === true) args.push("/admin");
  if (payload.width && payload.height) {
    args.push(
      `/w:${numberIn(payload.width, 200, 8192)}`,
      `/h:${numberIn(payload.height, 200, 8192)}`,
    );
  }
  return args;
}

/**
 * @param {any} payload
 * @param {{
 *   platform?: NodeJS.Platform,
 *   systemRoot?: string,
 *   spawn?: typeof import("child_process").spawn,
 * }} [deps]
 * @returns {Promise<import("./types").ActionResult>}
 */
async function openRemoteDesktop(payload, deps = {}) {
  if ((deps.platform ?? process.platform) !== "win32") {
    return { success: false, error: "Only on Windows" };
  }
  const args = mstscArgs(payload);
  const spawn = deps.spawn ?? require("child_process").spawn;
  const root = deps.systemRoot ?? process.env["SystemRoot"] ?? "C:\\Windows";
  return new Promise((resolve) => {
    const child = spawn(path.win32.join(root, "System32", "mstsc.exe"), args, {
      detached: true,
      stdio: "ignore",
    });
    child.once("error", (error) =>
      resolve({ success: false, error: error.message }),
    );
    child.once("spawn", () => {
      child.unref();
      resolve({ success: true });
    });
  });
}

module.exports = { mstscArgs, openRemoteDesktop };
