// The argument check for every IPC channel that takes arguments. Each one
// returns the list of arguments its handler gets.

const { DELAYS } = require("./app-lock-store.cjs");
const { appLockLook } = require("./app-lock-look.cjs");
const { validators: v } = require("./ipc-guard.cjs");

const UPDATE_MODES = new Set(["automatic", "prompt", "never"]);

/** @param {unknown} value */
const pin = (value) => v.string(value, { max: 64, name: "pin" });

/** @param {any} choices */
function lockChoices(choices) {
  /** @type {Record<string, unknown>} */
  const picked = {};
  if (DELAYS.includes(choices?.delay)) picked.delay = choices.delay;
  for (const key of ["onSleep", "biometrics"]) {
    if (typeof choices?.[key] === "boolean") picked[key] = choices[key];
  }
  return picked;
}

const MAX_HOST_SHORTCUTS = 64;
const SYSTEM_TEXTS = [
  "lockedAlertTitle",
  "lockedAlertBody",
  "pinnedHosts",
  "recentHosts",
];

/** @param {any} changes only the known switches of the right type */
function systemChanges(changes) {
  /** @type {Record<string, unknown>} */
  const picked = {};
  for (const key of [
    "notifications",
    "startAtLogin",
    "startInTray",
    "hostShortcuts",
  ]) {
    if (typeof changes?.[key] === "boolean") picked[key] = changes[key];
  }
  if (typeof changes?.quickTerminalKeys === "string") {
    picked.quickTerminalKeys = changes.quickTerminalKeys.slice(0, 64);
  }
  return picked;
}

/** @param {any} texts */
function systemTexts(texts) {
  return Object.fromEntries(
    SYSTEM_TEXTS.map((key) => [
      key,
      typeof texts?.[key] === "string" ? texts[key].slice(0, 200) : "",
    ]),
  );
}

/** @type {Record<string, (...args: any[]) => unknown[]>} */
const IPC_ARGS = {
  "app-lock:set-pin": (next, current) => [
    pin(next),
    current === undefined ? undefined : pin(current),
  ],
  "app-lock:turn-off": (current) => [pin(current)],
  "app-lock:choose": (choices) => [lockChoices(choices)],
  "app-lock:look": (look) => [appLockLook(look)],
  "embedded-view-open": (options) => [v.viewOpen(options)],
  "embedded-view-bounds": (id, bounds) => [v.viewId(id), v.bounds(bounds)],
  "embedded-view-visible": (id, visible) => [v.viewId(id), visible === true],
  "embedded-view-close": (id) => [v.viewId(id)],
  "embedded-view-navigate": (id, action) => [
    v.viewId(id),
    action === "reload" ? "reload" : "back",
  ],
  "embedded-view-sign-in": (id, username, password) => [
    v.viewId(id),
    v.string(username, { min: 0, max: 512, name: "username" }),
    v.string(password, { min: 0, max: 512, name: "password" }),
  ],
  "set-title-bar-overlay": (colors) => [v.titleBarColors(colors)],
  // The handler answers a bad URL or port itself, so only types are checked.
  "external-browser-login": (authUrl, callbackPort, callbackState) => [
    v.string(authUrl, { min: 1, max: 8192, name: "authUrl" }),
    Number.isInteger(callbackPort) ? callbackPort : -1,
    ...(callbackState === undefined
      ? []
      : [v.string(callbackState, { min: 1, max: 128, name: "callbackState" })]),
  ],
  "set-sign-in-server": (serverUrl) => [
    serverUrl === null
      ? null
      : v.string(serverUrl, { min: 1, max: 4096, name: "serverUrl" }),
  ],
  "proxy-sign-in": (serverUrl, title) => [
    v.string(serverUrl, { min: 1, max: 4096, name: "serverUrl" }),
    typeof title === "string" ? title.slice(0, 200) : undefined,
  ],
  "save-desktop-settings": (settings) => [v.plainObject(settings, "settings")],
  "set-tray-notice-text": (text) => [v.trayNotice(text)],
  "system-features:set": (changes) => [systemChanges(changes)],
  "system-features:hosts": (hosts) => [
    Array.isArray(hosts) ? hosts.slice(0, MAX_HOST_SHORTCUTS) : [],
  ],
  "system-features:texts": (texts) => [systemTexts(texts)],
  "desktop-update-set-mode": (mode) => {
    if (!UPDATE_MODES.has(mode)) throw new Error("Unknown update mode");
    return [mode];
  },
  "get-setting": (key) => [v.settingKey(key)],
  "set-setting": (key, value) => [v.settingKey(key), v.settingValue(value)],
  "clipboard-write-text": (text) => [v.clipboardText(text)],
  "clipboard-write-secret": (text, seconds) => [
    v.clipboardText(text),
    Number.isInteger(seconds) && seconds > 0 ? seconds : 0,
  ],
  "download-url": (url) => [v.string(url, { min: 1, max: 4096, name: "url" })],
  "show-save-dialog": (options) => [v.dialogOptions(options)],
  "show-open-dialog": (options) => [v.dialogOptions(options)],
  "create-temp-file": (data) => [v.tempFile(data)],
  "create-temp-folder": (data) => [v.tempFolder(data)],
  "start-drag-to-desktop": (data) => [{ tempId: v.tempId(data?.tempId) }],
  "start-drag-files": (ids) => [v.tempIds(ids)],
  "cleanup-temp-file": (id) => [v.tempId(id)],
  "copy-temp-files": (id) => [v.tempId(id)],
  "local-shells-add": (shell) => [
    {
      name: v.string(shell?.name ?? "", { max: 40, name: "name" }),
      args: v.string(shell?.args ?? "", { max: 2048, name: "args" }),
      cwd: v.string(shell?.cwd ?? "", { max: 4096, name: "cwd" }),
    },
  ],
  "local-shells-remove": (id) => [
    v.string(id, { max: 64, pattern: /^user:[\w-]+$/, name: "id" }),
  ],
};

module.exports = { IPC_ARGS };
