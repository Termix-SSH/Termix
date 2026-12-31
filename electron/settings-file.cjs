// settings.json: small settings the page keeps in the app's data folder.

const fs = require("fs");
const path = require("path");
const { writeJson } = require("./desktop-settings.cjs");
const { errorMessage } = require("./error-text.cjs");

// Saved by the file manager after the user picks an editor in a file dialog.
const EXTERNAL_EDITOR_SETTING = "fileManager.externalEditorPath";

/** @param {string} dir */
function createSettingsFile(dir) {
  const file = path.join(dir, "settings.json");
  // Paths the user picked in an open dialog this session. Only these may be
  // saved as the external editor, so the page cannot name an executable.
  /** @type {Set<unknown>} */
  const pickedInDialog = new Set();

  /** @returns {Record<string, unknown>} */
  function readAll() {
    if (!fs.existsSync(file)) return {};
    const text = fs.readFileSync(file, "utf8");
    try {
      const saved = JSON.parse(text);
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      // Damaged. The next change writes a good one again.
      return {};
    }
  }

  /** @param {string} key */
  const read = (key) => {
    const saved = readAll();
    return Object.hasOwn(saved, key) ? (saved[key] ?? null) : null;
  };

  return {
    read,

    /**
     * @param {string} key
     * @param {unknown} value
     * @returns {import("./types").ActionResult}
     */
    write(key, value) {
      if (
        key === EXTERNAL_EDITOR_SETTING &&
        value &&
        !pickedInDialog.has(value)
      ) {
        return {
          success: false,
          error: "Choose the editor in the file dialog",
        };
      }
      try {
        writeJson(file, { ...readAll(), [key]: value });
        return { success: true };
      } catch (error) {
        console.error("Error saving setting:", error);
        return { success: false, error: errorMessage(error) };
      }
    },

    /** @param {string[]} paths */
    pickedPaths(paths) {
      for (const picked of paths) pickedInDialog.add(picked);
    },

    externalEditor() {
      const value = read(EXTERNAL_EDITOR_SETTING);
      return typeof value === "string" && value ? value : null;
    },
  };
}

module.exports = { createSettingsFile };
