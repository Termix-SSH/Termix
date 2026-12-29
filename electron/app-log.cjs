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

// The log of the start before it stays next to it once it got this big.
const MAX_LOG_BYTES = 5 * 1024 * 1024;

/** @param {string} logFile */
function startNewLog(logFile) {
  try {
    if (fs.statSync(logFile).size > MAX_LOG_BYTES) {
      fs.renameSync(logFile, `${logFile}.old`);
    }
  } catch {
    // None yet, or a folder that can't be written.
  }
}

/** @param {unknown} value */
function logText(value) {
  if (value instanceof Error) return value.stack ?? String(value);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/**
 * Writes each line to the file and the console.
 * @param {string} logFile
 * @returns {import("./types").Log}
 */
function createLog(logFile) {
  startNewLog(logFile);
  return (...args) => {
    const message = args.map(logText).join(" ");
    try {
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`);
    } catch {
      // A full or read only disk must not stop the app.
    }
    console.log(...args);
  };
}

module.exports = { setupDataDir, createLog };
