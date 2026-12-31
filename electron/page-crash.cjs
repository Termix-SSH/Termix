// What happens when a window's page dies, such as when it ran out of memory.
// It loads again by itself, a few times.

const MAX_RELOADS = 3;
const WINDOW_MS = 5 * 60_000;

/**
 * @param {{
 *   window: import("electron").BrowserWindow,
 *   log: import("./types").Log,
 *   onGivenUp?: () => void,
 *   now?: () => number,
 * }} deps
 */
function reloadAfterCrash({ window, log, onGivenUp, now = Date.now }) {
  /** @type {number[]} */
  let reloads = [];
  window.webContents.on("render-process-gone", (_event, { reason }) => {
    log("The page's process is gone:", reason);
    if (reason === "clean-exit" || window.isDestroyed()) return;
    reloads = reloads.filter((time) => now() - time < WINDOW_MS);
    if (reloads.length >= MAX_RELOADS) {
      onGivenUp?.();
      return;
    }
    reloads.push(now());
    window.webContents.reload();
  });
}

module.exports = { reloadAfterCrash };
