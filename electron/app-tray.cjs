// The tray icon (menu bar icon on macOS), and the notice the first time
// closing the window keeps the app there.

const path = require("path");
const { getUnpackedAppRoot } = require("./backend-paths.cjs");
const { quitApp, showTrayNotice, stockGnome } = require("./app-quit.cjs");
const {
  hideWindow,
  openWindow,
  saveWindowPlace,
  showMainWindow,
} = require("./main-window.cjs");
const { errorMessage } = require("./error-text.cjs");

/**
 * @param {Pick<typeof import("electron").nativeImage, "createFromPath">} nativeImage
 * @param {string} iconDir
 */
function linuxTrayIcon(nativeImage, iconDir) {
  for (const size of ["32x32", "24x24", "48x48"]) {
    const image = nativeImage.createFromPath(path.join(iconDir, `${size}.png`));
    if (!image.isEmpty()) return image;
  }
  return null;
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "Menu" | "Tray" | "nativeImage" | "Notification">,
 *   state: import("./types").AppState,
 *   appRoot: string,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings" | "saveDesktopSettings">,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createAppTray({
  electron: { app, Menu, Tray, nativeImage, Notification },
  state,
  appRoot,
  desktopSettings,
  log,
  platform = process.platform,
}) {
  // The system reads tray icons itself, so they can't come from the asar.
  const publicRoot = path.join(getUnpackedAppRoot(appRoot), "public");
  // In the user's language; the page sends it, since main has no translations.
  /** @type {import("./types").TrayNoticeText | null} */
  let noticeText = null;

  function trayIcon() {
    if (platform === "win32") return path.join(publicRoot, "icon.ico");
    const iconDir = path.join(publicRoot, "icons");
    if (platform !== "darwin") return linuxTrayIcon(nativeImage, iconDir);
    const monochrome =
      desktopSettings.getDesktopSettings().macTrayIcon !== "color";
    const icon = nativeImage.createFromPath(
      path.join(iconDir, monochrome ? "trayTemplate.png" : "16x16.png"),
    );
    icon.setTemplateImage(monochrome);
    return icon;
  }

  function create() {
    if (
      platform === "darwin" &&
      desktopSettings.getDesktopSettings().macTrayIcon === "hidden"
    )
      return;
    try {
      const icon = trayIcon();
      if (!icon) {
        log("Tray icon not found, skipping the system tray");
        return;
      }
      if (stockGnome(platform, process.env)) {
        log(
          "GNOME shows tray icons only with the AppIndicator extension installed",
        );
      }

      const tray = new Tray(icon);
      state.tray = tray;
      tray.setToolTip("Termix");
      setMenu();
      tray.on("click", () => {
        const window = openWindow(state);
        if (state.appLock?.isLocked()) state.appLock.toggle();
        // Windows calls a minimized window visible.
        else if (window?.isVisible() && !window.isMinimized())
          hideWindow(window, platform);
        else showMainWindow(state);
      });
      log("System tray created");
    } catch (error) {
      state.tray = null;
      log("Failed to create system tray:", errorMessage(error));
    }
  }

  function setMenu() {
    state.tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Show Window", click: () => showMainWindow(state) },
        ...(state.appLock?.settings().on
          ? [{ label: "Lock", click: () => void state.appLock?.lock() }]
          : []),
        {
          label: "Quit",
          click: () => {
            state.isQuitting = true;
            saveWindowPlace(state.mainWindow, desktopSettings, log);
            quitApp(app, state.mainWindow);
          },
        },
      ]),
    );
  }

  return {
    create,

    /** The menu has Lock in it only while the app lock is on. */
    updateMenu: setMenu,

    /** @param {import("./types").MacTrayIcon} style */
    setMacIcon(style) {
      desktopSettings.saveDesktopSettings({ macTrayIcon: style });
      if (state.tray && !state.tray.isDestroyed()) state.tray.destroy();
      state.tray = null;
      create();
      // Without the icon the window is the only way back to the app.
      if (style === "hidden") showMainWindow(state);
    },

    /** @param {import("./types").TrayNoticeText | null} text */
    setNoticeText(text) {
      noticeText = text;
    },

    showNoticeOnce() {
      if (desktopSettings.getDesktopSettings().trayNoticeShown) return;
      try {
        showTrayNotice({
          platform,
          tray: state.tray,
          Notification,
          text: noticeText,
          onShown: markNoticeShown,
        });
      } catch (error) {
        log("Failed to show the tray notice:", errorMessage(error));
      }
    },
  };

  // One function for every call: the tray balloon removes its old listener.
  function markNoticeShown() {
    desktopSettings.saveDesktopSettings({ trayNoticeShown: true });
  }
}

module.exports = { createAppTray };
