// Shells the user added to the desktop app's own terminal. Only main writes
// this list, and only after a file dialog and a confirm box on this computer,
// so no page or server can name a program to run. The backend reads it
// (src/backend/plugins/desktop-local/local-shells.ts).

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const FILE = "local-shells.json";
const MAX_SHELLS = 20;

/**
 * Splits a line of arguments on spaces. Quotes keep words together.
 * @param {string} line
 */
function splitArgs(line) {
  const args = [];
  let current = "";
  let quote = "";
  let started = false;
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = "";
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

/** @param {string} folder */
function expandHome(folder) {
  return folder === "~" || /^~[\\/]/.test(folder)
    ? path.join(os.homedir(), folder.slice(1))
    : folder;
}

/** @param {string} folder */
function isFolder(folder) {
  try {
    return path.isAbsolute(folder) && fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {{
 *   dialog: Pick<import("electron").Dialog, "showOpenDialog" | "showMessageBox">,
 *   dir: string,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createLocalShells({ dialog, dir, platform = process.platform }) {
  const file = path.join(dir, FILE);

  /** @returns {any[]} */
  function readAll() {
    try {
      const list = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  /** @param {unknown[]} list */
  function writeAll(list) {
    fs.mkdirSync(dir, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(list, null, 2), {
      mode: 0o600,
    });
    fs.renameSync(temporary, file);
  }

  return {
    /**
     * Asks for the program, then shows everything that will run before adding.
     * @param {import("electron").BrowserWindow} window
     * @param {{ name: string, args: string, cwd: string }} shell
     * @returns {Promise<import("../src/types/desktop-bridge.js").DesktopShellAdded>}
     */
    async add(window, { name, args, cwd }) {
      if (readAll().length >= MAX_SHELLS) return { reason: "limit" };
      const folder = expandHome(cwd.trim());
      if (folder && !isFolder(folder)) return { reason: "folder" };

      const picked = await dialog.showOpenDialog(window, {
        title: "Choose a shell program",
        properties: ["openFile", "showHiddenFiles"],
        ...(platform === "win32"
          ? { filters: [{ name: "Programs", extensions: ["exe"] }] }
          : {}),
      });
      const program = picked.filePaths[0];
      if (picked.canceled || !program) return { reason: "cancelled" };

      const list = splitArgs(args);
      const answer = await dialog.showMessageBox(window, {
        type: "question",
        message: "Add this shell to Termix?",
        detail: [
          `Program: ${program}`,
          `Arguments: ${list.length ? list.map((arg) => JSON.stringify(arg)).join(" ") : "none"}`,
          `Start folder: ${folder || "home folder"}`,
        ].join("\n"),
        buttons: ["Add", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (answer.response !== 0) return { reason: "cancelled" };

      const id = `user:${crypto.randomUUID()}`;
      writeAll([
        ...readAll(),
        {
          id,
          name: name.trim() || path.parse(program).name,
          path: program,
          args: list,
          ...(folder ? { cwd: folder } : {}),
        },
      ]);
      return { id };
    },

    /** @param {string} id */
    remove(id) {
      writeAll(readAll().filter((shell) => shell?.id !== id));
    },
  };
}

module.exports = { createLocalShells, splitArgs };
