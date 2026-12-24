// The global shortcut that brings up a terminal from anywhere, and puts the
// window away again on a second press. Off until keys are chosen. On Wayland
// Electron asks the global shortcuts portal.

const { showMainWindow, openWindow } = require("./main-window.cjs");

const MODIFIERS = new Set(["Control", "Alt", "Shift", "Super", "Command"]);
const KEY =
  /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Return|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Plus|[`\-=[\]\\;',./])$/;

/**
 * An accelerator the app will register: at least one modifier that keeps it
 * out of normal typing, then one key. F keys may stand alone.
 * @param {unknown} value
 */
function isAccelerator(value) {
  if (typeof value !== "string" || value.length > 64) return false;
  const parts = value.split("+");
  const key = parts.pop() ?? "";
  if (!KEY.test(key)) return false;
  if (new Set(parts).size !== parts.length) return false;
  if (!parts.every((part) => MODIFIERS.has(part))) return false;
  return /^F\d+$/.test(key) || parts.some((part) => part !== "Shift");
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "globalShortcut">,
 *   state: import("./types").AppState,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings">,
 *   createWindow: () => void,
 *   open: (link: import("./types").LinkItem) => void,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 *   env?: NodeJS.ProcessEnv,
 * }} deps
 */
function createGlobalHotkey({
  electron: { app, globalShortcut },
  state,
  desktopSettings,
  createWindow,
  open,
  log,
  platform = process.platform,
  env = process.env,
}) {
  /** @type {string | null} */
  let registered = null;
  /** @type {"off" | "on" | "taken"} */
  let status = "off";

  function putAway() {
    const window = openWindow(state);
    if (!window) return;
    // Hiding only the window would leave the app in front on macOS.
    if (platform === "darwin") app.hide();
    // Stock GNOME shows no tray, so a hidden window looks closed.
    else if (
      platform === "linux" &&
      /gnome/i.test(env.XDG_CURRENT_DESKTOP || "")
    )
      window.minimize();
    else window.hide();
  }

  function press() {
    const window = openWindow(state);
    if (window?.isVisible() && window.isFocused() && !window.isMinimized()) {
      putAway();
      return;
    }
    // Waits for the unlock when the app is locked.
    open({ action: "terminal" });
    if (platform === "darwin") app.focus({ steal: true });
    if (!showMainWindow(state)) createWindow();
  }

  function unregister() {
    if (registered) globalShortcut.unregister(registered);
    registered = null;
  }

  function apply() {
    const keys = desktopSettings.getDesktopSettings().quickTerminalKeys;
    unregister();
    status = "off";
    if (!isAccelerator(keys)) return status;
    status = "taken";
    try {
      if (globalShortcut.register(keys, press)) {
        registered = keys;
        status = "on";
      } else {
        log("The global shortcut is held by another program:", keys);
      }
    } catch (error) {
      log("Could not register the global shortcut:", String(error));
    }
    return status;
  }

  return { apply, unregister, press, status: () => status };
}

module.exports = { createGlobalHotkey, isAccelerator };
