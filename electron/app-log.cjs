// Where the desktop app keeps its data, and its own log file.

const fs = require("fs");
const path = require("path");

/**
 * Portable mode: with a `.portable` marker next to the executable, all data
 * goes in a `data` folder beside it instead of the user's profile.
 * TERMIX_DATA_DIR names any folder.
 * @param {Pick<import("electron").App, "isPackaged" | "setPath">} app
 * @param {string} execPath
 */
function setupDataDir(app, execPath = process.execPath) {
  const exeDir = path.dirname(execPath);
  const portable =
    app.isPackaged && fs.existsSync(path.join(exeDir, ".portable"));
  const dir =
    process.env.TERMIX_DATA_DIR ||
    (portable ? path.join(exeDir, "data") : null);
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    app.setPath("userData", dir);
  } catch {
    // Keep the default folder when this one can't be made.
  }
}

/**
 * Writes each line to the file and the console.
 * @param {string} logFile
 * @returns {import("./types").Log}
 */
function createLog(logFile) {
  return (...args) => {
    const message = args
      .map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a)))
      .join(" ");
    try {
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`);
    } catch {
      // A full or read only disk must not stop the app.
    }
    console.log(...args);
  };
}

module.exports = { setupDataDir, createLog };
