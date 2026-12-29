// Starts the updater: where it looks for releases, and how it checks one
// before installing it.

const fs = require("fs");
const autoUpdates = require("./auto-updater.cjs");
const {
  REVOCATIONS_URL,
  createReleaseVerifier,
  sigstoreBundleVerifier,
} = require("./update-verify.cjs");
const { sendToPage } = require("./main-window.cjs");

const MAX_REVOCATIONS_LENGTH = 1024 * 1024;

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "autoUpdater" | "net">,
 *   state: import("./types").AppState,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings" | "saveDesktopSettings">,
 *   sigstoreCache: string,
 *   log: import("./types").Log,
 * }} deps
 */
function startAppUpdater({
  electron: { app, autoUpdater, net },
  state,
  desktopSettings,
  sigstoreCache,
  log,
}) {
  const kind = autoUpdates.getInstallKind({
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    mas: !!process.mas,
    env: process.env,
    execPath: process.execPath,
    resourcesPath: process.resourcesPath,
    exists: (target) => fs.existsSync(target),
    canWrite: (target) => {
      try {
        fs.accessSync(target, fs.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
    readFile: (target) => fs.readFileSync(target, "utf8"),
  });
  log("Updater install kind:", kind);

  /**
   * @param {string} url
   * @param {string} what
   * @param {RequestInit} [init]
   */
  async function get(url, what, init) {
    const response = await net.fetch(url, init);
    if (!response.ok) throw new Error(`${what} returned ${response.status}`);
    return response;
  }

  const verifier = createReleaseVerifier({
    fetchAsset: async (tag, name) => {
      const response = await net.fetch(
        `${autoUpdates.DOWNLOAD_BASE}${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
      );
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`${name} returned ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    },
    verifyBundle: sigstoreBundleVerifier({ cachePath: sigstoreCache, log }),
    fetchRevocations: async () => {
      const response = await get(REVOCATIONS_URL, "revocation list");
      const text = await response.text();
      if (text.length > MAX_REVOCATIONS_LENGTH) {
        throw new Error("revocation list too big");
      }
      return JSON.parse(text);
    },
    fs,
    log,
  });

  const updater = autoUpdates.createUpdater({
    currentVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    kind,
    getMode: () => desktopSettings.getDesktopSettings().updateMode,
    saveMode: (mode) =>
      desktopSettings.saveDesktopSettings({ updateMode: mode }),
    fetchReleases: async () => {
      const response = await get(autoUpdates.RELEASES_API, "GitHub releases", {
        headers: { Accept: "application/vnd.github+json" },
      });
      return response.json();
    },
    loadAutoUpdater: () => require("electron-updater").autoUpdater,
    loadSquirrel: () => autoUpdater,
    send: (update) => sendToPage(state, "desktop-update-state", update),
    log,
    beforeInstall: () => {
      state.isQuitting = true;
    },
    installFailed: () => {
      state.isQuitting = false;
    },
    verifier,
    removeFile: (file) => {
      if (typeof file === "string" && file) fs.rmSync(file, { force: true });
    },
  });
  updater.start();
  return updater;
}

module.exports = { startAppUpdater };
