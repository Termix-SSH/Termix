/**
 * @param {Pick<import("electron").App, "quit">} app
 * @param {Pick<import("electron").BrowserWindow, "destroy"> | null} [window]
 */
function quitApp(app, window) {
  window?.destroy();
  app.quit();
}

/**
 * Quits and starts again, as the AppImage when it runs from one.
 * @param {Pick<import("electron").App, "quit" | "relaunch">} app
 * @param {Pick<import("./types").AppState, "isQuitting">} state
 */
function restartApp(app, state) {
  state.isQuitting = true;
  app.relaunch(
    process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined,
  );
  app.quit();
}

/**
 * Stock GNOME shows no tray icons, so nothing there brings a hidden window
 * back.
 * @param {string} platform
 * @param {NodeJS.ProcessEnv} [env]
 */
function stockGnome(platform, env) {
  return platform === "linux" && /gnome/i.test(env?.XDG_CURRENT_DESKTOP || "");
}

/**
 * What closing the main window does: "close" lets it go, "hide" keeps the app
 * in the tray, "quit" quits the whole app.
 * @param {{
 *   isQuitting: boolean,
 *   hasTray: boolean,
 *   platform: string,
 *   env?: NodeJS.ProcessEnv,
 *   closeToTray?: boolean,
 * }} options
 */
function closeAction({ isQuitting, hasTray, platform, env, closeToTray }) {
  if (isQuitting || !hasTray) return "close";
  // Quit in the GNOME dock only closes windows, so closing quits there.
  if (stockGnome(platform, env)) return "quit";
  return closeToTray === false ? "quit" : "hide";
}

/**
 * Shows the first close to tray notice. It only counts as seen once the
 * system says it appeared, so one hidden by Do Not Disturb shows next time.
 * Windows uses the tray balloon, which works without a Start menu shortcut,
 * so the portable build shows it too.
 * @param {{
 *   platform: string,
 *   tray: import("electron").Tray | null,
 *   Notification: typeof import("electron").Notification,
 *   text: import("./types").TrayNoticeText | null,
 *   onShown: () => void,
 * }} options
 */
function showTrayNotice({ platform, tray, Notification, text, onShown }) {
  if (!text) return false;
  if (platform === "win32" && tray && !tray.isDestroyed()) {
    tray.removeListener("balloon-show", onShown);
    tray.once("balloon-show", onShown);
    tray.displayBalloon({
      title: text.title,
      content: text.body,
      iconType: "info",
      noSound: true,
    });
    return true;
  }
  if (!Notification.isSupported()) return false;
  const notice = new Notification({ ...text, silent: true });
  notice.once("show", onShown);
  notice.show();
  return true;
}

module.exports = {
  quitApp,
  closeAction,
  restartApp,
  showTrayNotice,
  stockGnome,
};
