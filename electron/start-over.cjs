// "Start over" for a forgotten app lock PIN. Everything the app keeps, the
// lock included, moves to a folder inside the data folder, so it is no way
// around the lock. It has to run before Chromium opens its files, so the
// lock window only leaves a note and starts the app again.

const fs = require("fs");
const path = require("path");

const NOTE = "start-over.json";
const LOCK_FILE = "app-lock.json";
const FOLDER = "set-aside-";

// Chromium holds these open or makes them again; none has anything of the
// user's in it.
const LEAVE =
  /^(Singleton.*|lockfile|Crashpad|.*Cache|DevToolsActivePort|termix-main\.log)$/i;

/** @param {string} dir */
function askToStartOver(dir) {
  fs.writeFileSync(path.join(dir, NOTE), "{}", { mode: 0o600 });
}

/**
 * Moves the data away when the last run asked for it. When one file can't be
 * moved everything goes back, and the app is still locked.
 * @param {string} dir
 * @param {import("./types").Log} log
 */
function startOverIfAsked(dir, log, now = new Date()) {
  const note = path.join(dir, NOTE);
  if (!fs.existsSync(note)) return false;
  fs.rmSync(note, { force: true });

  const stamp = now.toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const aside = path.join(dir, FOLDER + stamp);
  /** @type {string[]} */
  const moved = [];
  try {
    fs.mkdirSync(aside, { mode: 0o700 });
    const names = fs
      .readdirSync(dir)
      .filter((name) => !name.startsWith(FOLDER) && !LEAVE.test(name))
      // The lock goes last, so a crash half way leaves the app locked.
      .sort((a, b) => Number(a === LOCK_FILE) - Number(b === LOCK_FILE));
    for (const name of names) {
      fs.renameSync(path.join(dir, name), path.join(aside, name));
      moved.push(name);
    }
    log(`Started over. The old data is in ${aside}`);
    return true;
  } catch (error) {
    log("Could not start over:", String(error));
    for (const name of moved.reverse()) {
      try {
        fs.renameSync(path.join(aside, name), path.join(dir, name));
      } catch (undoError) {
        log(`Could not move ${name} back:`, String(undoError));
      }
    }
    return false;
  }
}

module.exports = { askToStartOver, startOverIfAsked, LOCK_FILE };
