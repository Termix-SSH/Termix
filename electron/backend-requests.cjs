// Requests from the embedded backend to main, mostly for plugins with
// desktop permissions.

const path = require("path");
const { openInEditor } = require("./open-in-editor.cjs");
const { openRemoteDesktop } = require("./remote-desktop-client.cjs");
const linkedServer = require("./linked-server.cjs");
const {
  parseResolvedProxy,
  validateProxyTargetUrl,
} = require("./proxy-resolver.cjs");
const { errorMessage } = require("./error-text.cjs");

/**
 * A plain absolute path on this machine, never a URL or a relative path.
 * @param {any} payload
 */
function localPath(payload) {
  const value = payload?.path;
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 4096 ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    /^[a-z][a-z0-9+.-]+:\/\//i.test(value)
  ) {
    throw new Error("Bad path");
  }
  return path.normalize(value);
}

// These put something on the screen, so they wait for nobody while locked.
const SHOWS_SOMETHING = new Set([
  "open-isolated-window",
  "shell-show-item",
  "shell-open-path",
  "shell-open-editor",
  "open-remote-desktop",
]);

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "session" | "shell">,
 *   isolatedWindows: Pick<import("./types").IsolatedWindows, "open">,
 *   embeddedViews: Pick<import("./types").EmbeddedViews, "addGrant">,
 *   settingsFile: Pick<import("./types").SettingsFile, "externalEditor">,
 *   isLocked: () => boolean,
 *   bundledNode: () => string | null,
 *   notify?: {
 *     show: (payload: unknown) => boolean,
 *     clear: (origin: "local" | "linked" | null) => void,
 *   },
 *   log: import("./types").Log,
 * }} deps
 */
function createBackendRequests({
  electron: { session, shell },
  isolatedWindows,
  embeddedViews,
  settingsFile,
  isLocked,
  bundledNode,
  notify,
  log,
}) {
  /** @type {Record<string, (payload: any) => unknown>} */
  const handlers = {
    "open-isolated-window": (payload) => isolatedWindows.open(payload),
    // A plugin's backend lets its frames show one page (ctx.desktop.grantView).
    "web-view-grant": (payload) => embeddedViews.addGrant(payload),
    // Plugins open OS clients themselves now (desktop:local), so none is wired here.
    "launch-external-client": (payload) => ({
      success: false,
      error: `No external client for ${payload?.protocol ?? "this protocol"}`,
    }),
    // Generic shell actions for a plugin's desktop:local file work.
    "shell-trash-item": async (payload) => {
      await shell.trashItem(localPath(payload));
      return { success: true };
    },
    "shell-show-item": (payload) => {
      shell.showItemInFolder(localPath(payload));
      return { success: true };
    },
    "shell-open-path": async (payload) => {
      const error = await shell.openPath(localPath(payload));
      return error ? { success: false, error } : { success: true };
    },
    // The editor is only ever the one picked in a file dialog (set-setting).
    "shell-open-editor": (payload) =>
      openInEditor(localPath(payload), {
        editorPath: settingsFile.externalEditor,
        openPath: (target) => shell.openPath(target),
      }),
    // Windows Remote Desktop for an address, started without a .rdp file.
    "open-remote-desktop": (payload) => openRemoteDesktop(payload),
    // An alert the backend wants the system to show. While locked it says
    // only that there is one.
    "system-notification": (payload) => ({
      shown: notify?.show(payload) === true,
    }),
    // Read somewhere else, so it needs nobody here.
    "system-notification-clear": (payload) => {
      notify?.clear(payload?.origin === "linked" ? "linked" : "local");
      return { success: true };
    },
    "sync-proxy-config": (payload) => {
      if (payload !== null && typeof payload !== "object") {
        throw new Error("Bad link config");
      }
      linkedServer.setLinkedServer(payload);
      return { success: true };
    },
    // The checked Node that plugins run on, for TLS that Electron's lacks.
    "bundled-node": () => bundledNode(),
    // The system's proxy for a request the backend makes (WinINET, macOS
    // System Configuration, --proxy-server).
    "resolve-proxy": async (payload) => {
      const targetUrl = validateProxyTargetUrl(payload?.url);
      return parseResolvedProxy(
        await session.defaultSession.resolveProxy(targetUrl),
      );
    },
  };

  /**
   * @param {any} message
   * @param {{ send?: (message: object) => unknown }} sender the process that asked
   */
  return async function handleBackendRequest(message, sender) {
    if (message?.type !== "backend-request") return;
    const { id, channel, payload } = message;
    /** @param {{ ok: boolean, result?: unknown, error?: string }} response */
    const reply = (response) => {
      try {
        sender.send?.({ type: "backend-response", id, ...response });
      } catch (error) {
        log("Failed to reply to backend request:", errorMessage(error));
      }
    };
    const handler = Object.hasOwn(handlers, channel) ? handlers[channel] : null;
    if (!handler) {
      reply({
        ok: false,
        error: `Unknown backend request channel: ${channel}`,
      });
      return;
    }
    if (isLocked() && SHOWS_SOMETHING.has(channel)) {
      reply({ ok: false, error: "Termix is locked" });
      return;
    }
    try {
      reply({ ok: true, result: await handler(payload) });
    } catch (error) {
      reply({ ok: false, error: errorMessage(error) });
    }
  };
}

module.exports = { createBackendRequests };
