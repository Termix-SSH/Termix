// The system features of the app in one place: notifications, start at login,
// host shortcuts and the global shortcut. The page reads and changes them
// here; the parts themselves live in their own files.

const { createGlobalHotkey, isAccelerator } = require("./global-hotkey.cjs");
const { createHostShortcuts } = require("./host-shortcuts.cjs");
const { createLoginStart } = require("./login-start.cjs");
const { showMainWindow } = require("./main-window.cjs");
const { createSystemNotifications } = require("./system-notifications.cjs");

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "BrowserWindow" | "globalShortcut" | "Menu" | "Notification">,
 *   state: import("./types").AppState,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings" | "saveDesktopSettings">,
 *   links: Pick<import("./types").LinkQueue, "push">,
 *   createWindow: () => void,
 *   icon: string,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createSystemFeatures({
  electron,
  state,
  desktopSettings,
  links,
  createWindow,
  icon,
  log,
  platform = process.platform,
}) {
  /** @type {import("./types").SystemTexts | null} */
  let texts = null;
  const getTexts = () => texts;
  const settings = () => desktopSettings.getDesktopSettings();

  /**
   * Hands it to the page and brings the app forward.
   * @param {import("./types").LinkItem} link
   */
  function openInApp(link) {
    links.push(link);
    if (!showMainWindow(state)) createWindow();
  }

  const notifications = createSystemNotifications({
    electron,
    state,
    desktopSettings,
    icon,
    getTexts,
    onClick: openInApp,
    log,
    platform,
  });
  const hostShortcuts = createHostShortcuts({
    electron,
    state,
    desktopSettings,
    getTexts,
    open: openInApp,
    log,
    platform,
  });
  const loginStart = createLoginStart({
    app: electron.app,
    log,
    platform,
  });
  const hotkey = createGlobalHotkey({
    electron,
    state,
    desktopSettings,
    createWindow,
    open: (link) => links.push(link),
    log,
    platform,
  });

  /** @returns {import("./types").SystemFeatureState} */
  function get() {
    const saved = settings();
    const login = loginStart.supported
      ? loginStart.read(saved.startInTray)
      : { on: false, blocked: null };
    return {
      notifications: {
        supported: electron.Notification.isSupported(),
        on: saved.systemNotifications,
      },
      startAtLogin: {
        supported: loginStart.supported,
        inTray: saved.startInTray,
        ...login,
      },
      hostShortcuts: hostShortcuts.kind
        ? { kind: hostShortcuts.kind, on: saved.hostShortcuts }
        : null,
      quickTerminal: {
        keys: saved.quickTerminalKeys,
        state: hotkey.status(),
      },
    };
  }

  /** @param {import("./types").SystemChanges} changes */
  async function set(changes) {
    if (changes.notifications !== undefined) {
      desktopSettings.saveDesktopSettings({
        systemNotifications: changes.notifications,
      });
      if (!changes.notifications) notifications.clear();
    }
    if (changes.hostShortcuts !== undefined) {
      desktopSettings.saveDesktopSettings({
        hostShortcuts: changes.hostShortcuts,
      });
      hostShortcuts.apply();
    }
    if (changes.quickTerminalKeys !== undefined) {
      const keys = changes.quickTerminalKeys;
      if (keys === "" || isAccelerator(keys)) {
        desktopSettings.saveDesktopSettings({ quickTerminalKeys: keys });
        hotkey.apply();
      }
    }
    if (
      loginStart.supported &&
      (changes.startAtLogin !== undefined || changes.startInTray !== undefined)
    ) {
      const before = loginStart.read(settings().startInTray);
      const inTray = changes.startInTray ?? settings().startInTray;
      desktopSettings.saveDesktopSettings({ startInTray: inTray });
      // Changing only the tray choice must not turn a blocked entry back on.
      const on = changes.startAtLogin ?? (before.on || null);
      if (on !== null) await loginStart.write(on, inTray);
    }
    return get();
  }

  return {
    get,
    set,
    notifications,
    hostShortcuts,
    loginStart,

    /** @param {import("./types").SystemTexts} next */
    setTexts(next) {
      texts = next;
      hostShortcuts.apply();
    },

    /** Once the app is ready. */
    start() {
      hotkey.apply();
      hostShortcuts.apply();
    },

    /** @param {boolean} locked */
    onLock(locked) {
      // What is on screen already must not stay readable.
      if (locked) notifications.clear();
      hostShortcuts.apply();
    },

    /** The page signed out: nothing of that account stays in the system. */
    onSignOut() {
      hostShortcuts.clear();
      notifications.clear();
    },

    quit() {
      hotkey.unregister();
      hostShortcuts.onQuit();
    },
  };
}

module.exports = { createSystemFeatures };
