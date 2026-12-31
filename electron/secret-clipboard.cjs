// Copied passwords: they carry the marks that keep them out of clipboard
// history, and leave the clipboard after a while if they are still on it.

const LONGEST_WAIT_S = 24 * 60 * 60;

/**
 * What each system's clipboard history looks at before it keeps an entry.
 * @param {string} platform
 * @returns {Record<string, Blob>}
 */
function historyMarks(platform) {
  /** @param {string} name */
  const raw = (name) => `electron application/osclipboard;format="${name}"`;
  // A DWORD of 0 means no.
  const no = () => new Blob([new Uint8Array(4)]);
  if (platform === "win32") {
    return {
      [raw("ExcludeClipboardContentFromMonitorProcessing")]: no(),
      [raw("CanIncludeInClipboardHistory")]: no(),
      [raw("CanUploadToCloudClipboard")]: no(),
    };
  }
  if (platform === "darwin") {
    return { [raw("org.nspasteboard.ConcealedType")]: new Blob(["1"]) };
  }
  return { [raw("x-kde-passwordManagerHint")]: new Blob(["secret"]) };
}

/**
 * @param {{
 *   clipboard: Electron.Clipboard,
 *   ClipboardItem: typeof Electron.ClipboardItem,
 *   platform?: string,
 *   log: (...args: unknown[]) => void,
 * }} deps
 */
function createSecretClipboard({
  clipboard,
  ClipboardItem,
  platform = process.platform,
  log,
}) {
  /** @type {{ text: string, timer?: NodeJS.Timeout } | null} */
  let held = null;

  const forget = () => {
    clearTimeout(held?.timer);
    held = null;
  };

  /** Empties the clipboard, unless something else was copied since. */
  async function clear() {
    const text = held?.text;
    forget();
    if (text === undefined) return;
    try {
      if ((await clipboard.readText()) === text) clipboard.clear();
    } catch {
      log("Could not clear a copied password from the clipboard");
    }
  }

  /**
   * @param {string} text
   * @param {number} seconds 0 leaves it on the clipboard
   */
  async function write(text, seconds) {
    forget();
    try {
      await clipboard.write([
        new ClipboardItem({ "text/plain": text, ...historyMarks(platform) }),
      ]);
    } catch {
      // Without the marks is better than not at all.
      await clipboard.writeText(text);
    }
    if (seconds > 0) {
      const wait = Math.min(seconds, LONGEST_WAIT_S) * 1000;
      forget();
      held = { text, timer: setTimeout(() => void clear(), wait) };
    }
    return true;
  }

  return { write, clear };
}

module.exports = { createSecretClipboard, historyMarks };
