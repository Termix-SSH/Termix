// Alerts as system notifications while the app is in the background. The
// backend says which ones (it knows quiet hours and maintenance); here only
// what the screen and the app lock allow is decided.

const MAX_TITLE = 200;
const MAX_BODY = 400;
// Older ones are closed, so a busy night leaves no wall of them.
const MAX_SHOWN = 8;

/** @param {unknown} value @param {number} max */
function text(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/**
 * @param {any} payload what the backend sent
 * @returns {import("./types").AlertNotice | null}
 */
function readAlert(payload) {
  const title = text(payload?.title, MAX_TITLE);
  if (!title) return null;
  const hostId = Number(payload.hostId);
  return {
    origin: payload.origin === "linked" ? "linked" : "local",
    title,
    body: text(payload.body, MAX_BODY),
    severity: text(payload.severity, 16),
    hostId: Number.isSafeInteger(hostId) && hostId > 0 ? hostId : null,
  };
}

/**
 * What a click on the notification asks the page for.
 * @param {import("./types").AlertNotice} alert
 * @returns {import("./types").LinkItem}
 */
function clickAction({ origin, title, body, severity, hostId }) {
  return origin === "local"
    ? { action: "alerts" }
    : { action: "alert", title, body, severity, hostId };
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "BrowserWindow" | "Notification">,
 *   state: import("./types").AppState,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings">,
 *   icon?: string,
 *   getTexts: () => import("./types").SystemTexts | null,
 *   onClick: (action: import("./types").LinkItem) => void,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createSystemNotifications({
  electron: { BrowserWindow, Notification },
  desktopSettings,
  state,
  icon,
  getTexts,
  onClick,
  log,
  platform = process.platform,
}) {
  // Held here, or the click handler is collected with the notification.
  /** @type {Map<import("electron").Notification, "local" | "linked">} */
  const shown = new Map();

  /** @param {import("electron").Notification} notification */
  function forget(notification) {
    shown.delete(notification);
    notification.close();
  }

  /** @param {"local" | "linked" | null} [origin] all when null */
  function clear(origin = null) {
    for (const [notification, from] of shown) {
      if (!origin || origin === from) forget(notification);
    }
  }

  /** @param {unknown} payload */
  function show(payload) {
    const alert = readAlert(payload);
    if (!alert || !Notification.isSupported()) return false;
    if (!desktopSettings.getDesktopSettings().systemNotifications) return false;
    const locked = state.appLock?.isLocked() === true;
    // In front, the page pops it up itself.
    if (!locked && BrowserWindow.getFocusedWindow()) return false;

    const texts = getTexts();
    const content = locked
      ? {
          title: texts?.lockedAlertTitle || "Termix",
          body: texts?.lockedAlertBody || "",
        }
      : { title: alert.title, body: alert.body };
    try {
      const notification = new Notification({
        ...content,
        // Windows and macOS already show the app's own icon.
        ...(platform === "linux" && icon ? { icon } : {}),
        ...(alert.severity === "critical" && platform === "linux"
          ? { urgency: /** @type {const} */ ("critical") }
          : {}),
      });
      notification.on("click", () => {
        shown.delete(notification);
        onClick(locked ? { action: "alerts" } : clickAction(alert));
      });
      notification.on("close", () => shown.delete(notification));
      notification.on("failed", (_event, error) => {
        shown.delete(notification);
        log("Notification failed:", error);
      });
      shown.set(notification, alert.origin);
      for (const old of [...shown.keys()].slice(0, -MAX_SHOWN)) forget(old);
      notification.show();
      return true;
    } catch (error) {
      log("Could not show a notification:", String(error));
      return false;
    }
  }

  return { show, clear };
}

module.exports = { createSystemNotifications, readAlert, clickAction };
