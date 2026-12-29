// Where the main window was on the screen, so the next start opens it there.

const MIN_WIDTH = 800;
const MIN_HEIGHT = 600;
// How much of the window's top edge must still be on a screen to use it.
const MIN_VISIBLE = 100;
const TOP_EDGE = 40;

/**
 * @param {number} start
 * @param {number} size
 * @param {number} otherStart
 * @param {number} otherSize
 */
function overlap(start, size, otherStart, otherSize) {
  return Math.max(
    0,
    Math.min(start + size, otherStart + otherSize) -
      Math.max(start, otherStart),
  );
}

/**
 * The saved place, or null when it is broken or off every screen (a monitor
 * was unplugged). A window larger than its screen is shrunk to fit.
 * @param {any} saved
 * @param {import("electron").Rectangle[]} workAreas
 * @returns {import("./types").WindowPlace | null}
 */
function restorePlace(saved, workAreas) {
  if (!saved || typeof saved !== "object") return null;
  const place = [saved.x, saved.y, saved.width, saved.height];
  if (!place.every(Number.isFinite)) return null;
  const [x, y, width, height] = place.map(Math.round);
  if (width < MIN_WIDTH || height < MIN_HEIGHT) return null;
  const area = (Array.isArray(workAreas) ? workAreas : []).find(
    (a) =>
      overlap(x, width, a.x, a.width) >= MIN_VISIBLE &&
      overlap(y, TOP_EDGE, a.y, a.height) > 0,
  );
  if (!area) return null;
  return {
    x,
    y,
    width: Math.max(MIN_WIDTH, Math.min(width, area.width)),
    height: Math.max(MIN_HEIGHT, Math.min(height, area.height)),
    maximized: saved.maximized === true,
    fullScreen: saved.fullScreen === true,
  };
}

/**
 * The window's place to save. Normal bounds keep the size it had before it
 * was maximized or put in full screen.
 * @param {Pick<import("electron").BrowserWindow, "getNormalBounds" | "isMaximized" | "isFullScreen">} win
 * @returns {import("./types").WindowPlace}
 */
function placeOf(win) {
  const bounds = win.getNormalBounds();
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    maximized: win.isMaximized(),
    fullScreen: win.isFullScreen(),
  };
}

module.exports = { restorePlace, placeOf, MIN_WIDTH, MIN_HEIGHT };
