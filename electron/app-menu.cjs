// The application menu: the full menu bar on macOS, only what keyboard
// shortcuts need elsewhere.

const { windowsLinuxMenuTemplate } = require("./keyboard-shortcuts.cjs");
const { showMainWindow } = require("./main-window.cjs");

/** @type {[import("./types").MacTrayIcon, string][]} */
const MAC_TRAY_ICONS = [
  ["monochrome", "Monochrome"],
  ["color", "Color"],
  ["hidden", "Hidden"],
];

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "Menu">,
 *   state: import("./types").AppState,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings">,
 *   setMacIcon: (style: import("./types").MacTrayIcon) => void,
 *   createWindow: () => void,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createAppMenu({
  electron: { app, Menu },
  state,
  desktopSettings,
  setMacIcon,
  createWindow,
  platform = process.platform,
}) {
  /** @returns {import("electron").MenuItemConstructorOptions[]} */
  function macTemplate() {
    const current = desktopSettings.getDesktopSettings().macTrayIcon;
    return [
      {
        label: app.name,
        submenu: [
          { role: "about" },
          {
            label: "Menu Bar Icon",
            submenu: MAC_TRAY_ICONS.map(([style, label]) => ({
              label,
              type: "radio",
              checked: current === style,
              click: () => {
                setMacIcon(style);
                create();
              },
            })),
          },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      {
        label: "Window",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          { type: "separator" },
          { role: "front" },
          { type: "separator" },
          {
            label: app.name,
            accelerator: "CmdOrCtrl+0",
            click: () => {
              if (!showMainWindow(state)) createWindow();
            },
          },
          { role: "window" },
        ],
      },
    ];
  }

  function create() {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        platform === "darwin" ? macTemplate() : windowsLinuxMenuTemplate(),
      ),
    );
  }
  return create;
}

module.exports = { createAppMenu };
