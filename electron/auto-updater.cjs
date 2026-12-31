// Desktop self updates. The release is picked from the GitHub releases list
// instead of electron-updater's GitHub provider, because the repo also holds
// SDK and 2.9.x releases, and a new release exists a while before its files
// finish uploading. The channel file is uploaded last, so a release counts
// only once it has one for this platform.

const path = require("path");
const { errorCode, errorMessage } = require("./error-text.cjs");

const REPO = "Termix-SSH/Termix";
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const DOWNLOAD_BASE = `https://github.com/${REPO}/releases/download/`;
/** @type {string[]} */
const MODES = ["automatic", "prompt", "never"];
/** @type {UpdateState["mode"]} */
const DEFAULT_MODE = "prompt";
const FIRST_CHECK_DELAY = 30 * 1000;
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;

/** @typedef {import("../src/types/desktop-bridge.js").DesktopUpdateState} UpdateState */
/** @typedef {{ parts: number[], beta: number | null }} Version */
/**
 * @typedef {object} Release what the updater may move to
 * @property {string} tag
 * @property {string} version
 * @property {string} channel
 * @property {string} channelFile
 * @property {string} feedUrl
 * @property {string} releaseUrl
 */
/** @typedef {{ version: string, downloadedFile: string, files?: { url: string }[] }} Download */
/** @typedef {{ tag: string, sums: Map<string, string> }} Verified */

/**
 * @param {unknown} value
 * @returns {Version | null}
 */
function parseVersion(value) {
  const match = VERSION.exec(String(value || "").trim());
  if (!match) return null;
  return {
    parts: match.slice(1, 4).map(Number),
    beta: match[4] == null ? null : Number(match[4]),
  };
}

/**
 * A beta sorts before the release it leads up to.
 * @param {Version} a
 * @param {Version} b
 */
function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] - b.parts[i];
  }
  if (a.beta === b.beta) return 0;
  if (a.beta == null) return 1;
  if (b.beta == null) return -1;
  return a.beta - b.beta;
}

/**
 * Matches the names electron-builder writes and electron-updater reads.
 * @param {string} channel
 * @param {string} platform
 * @param {string} arch
 */
function channelFile(channel, platform, arch) {
  if (platform === "win32") return `${channel}.yml`;
  if (platform === "darwin") return `${channel}-mac.yml`;
  return `${channel}-linux${arch === "x64" ? "" : `-${arch}`}.yml`;
}

/**
 * The newest release this install should move to, or null. Stable installs
 * only see stable releases; a beta install also sees newer betas.
 * @param {any} releases
 * @param {{ currentVersion: string, platform: string, arch: string }} install
 * @returns {Release | null}
 */
function resolveRelease(releases, { currentVersion, platform, arch }) {
  const current = parseVersion(currentVersion);
  if (!current || !Array.isArray(releases)) return null;
  const allowBeta = current.beta != null;

  /** @type {{ release: any, version: Version }[]} */
  const newer = [];
  for (const release of releases) {
    if (!release || release.draft) continue;
    const version = parseVersion(release.tag_name);
    if (
      version &&
      release.tag_name.startsWith("v") &&
      (allowBeta || version.beta == null) &&
      compareVersions(version, current) > 0
    ) {
      newer.push({ release, version });
    }
  }
  const newest = newer.sort((a, b) => compareVersions(b.version, a.version))[0];
  if (!newest) return null;

  const { release, version } = newest;
  const channel = version.beta == null ? "latest" : "beta";
  const file = channelFile(channel, platform, arch);
  const assets = Array.isArray(release.assets) ? release.assets : [];
  if (!assets.some((/** @type {any} */ asset) => asset && asset.name === file))
    return null;

  return {
    tag: release.tag_name,
    version: release.tag_name.slice(1),
    channel,
    channelFile: file,
    feedUrl: `${DOWNLOAD_BASE}${release.tag_name}`,
    releaseUrl:
      release.html_url ||
      `https://github.com/${REPO}/releases/tag/${release.tag_name}`,
  };
}

/**
 * How this copy of the app was installed, which decides whether it can
 * replace itself:
 * - auto: NSIS, DMG, AppImage, deb or rpm, updated in place
 * - manual: MSI, Chocolatey, Flatpak, portable builds and 32-bit Windows, told where to download
 * - store: Mac App Store
 * - disabled: dev builds
 * @param {{
 *   platform: string,
 *   arch: string,
 *   isPackaged: boolean,
 *   mas: boolean,
 *   env: NodeJS.ProcessEnv,
 *   execPath: string,
 *   resourcesPath: string,
 *   exists: (target: string) => boolean,
 *   canWrite: (target: string) => boolean,
 *   readFile: (target: string) => string,
 * }} install
 * @returns {UpdateState["kind"]}
 */
function getInstallKind({
  platform,
  arch,
  isPackaged,
  mas,
  env,
  execPath,
  resourcesPath,
  exists,
  canWrite,
  readFile,
}) {
  if (!isPackaged) return "disabled";
  if (mas) return "store";

  if (platform === "linux") {
    if (env.FLATPAK_ID || exists("/.flatpak-info")) return "manual";
    if (env.APPIMAGE) {
      // The new file takes the old one's place, so its folder must allow it.
      return canWrite(path.dirname(env.APPIMAGE)) ? "auto" : "manual";
    }
    try {
      const type = readFile(path.join(resourcesPath, "package-type")).trim();
      // The AUR package reuses the deb's files, so ask dpkg if it owns us.
      if (type === "deb" && exists("/var/lib/dpkg/info/termix.list")) {
        return "auto";
      }
      // Atomic Fedora changes its packages only through rpm-ostree.
      if (type === "rpm" && !exists("/run/ostree-booted")) return "auto";
    } catch {
      // Not a package install.
    }
    return "manual";
  }

  if (platform === "win32") {
    if (arch !== "x64") return "manual";
    const uninstaller = path.join(
      path.dirname(execPath),
      "Uninstall Termix.exe",
    );
    return exists(uninstaller) ? "auto" : "manual";
  }

  if (platform === "darwin") {
    // Still running from the mounted DMG.
    return execPath.startsWith("/Volumes/") ? "manual" : "auto";
  }

  return "manual";
}

/**
 * @param {string} mode
 * @returns {mode is UpdateState["mode"]}
 */
function isMode(mode) {
  return MODES.includes(mode);
}

/** @param {string} mode */
function normalizeMode(mode) {
  return isMode(mode) ? mode : DEFAULT_MODE;
}

const NO_PROGRESS = {
  progress: null,
  transferred: null,
  total: null,
  bytesPerSecond: null,
};

/** @param {unknown} value */
function bytes(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

/**
 * The parts of an electron-updater progress event the window shows.
 * @param {any} progress
 */
function progressPatch(progress) {
  const percent = Number(progress?.percent);
  return {
    progress: Number.isFinite(percent)
      ? Math.min(100, Math.max(0, Math.round(percent)))
      : 0,
    transferred: bytes(progress?.transferred),
    total: bytes(progress?.total),
    bytesPerSecond: bytes(progress?.bytesPerSecond),
  };
}

/**
 * @param {{
 *   currentVersion: string,
 *   platform: string,
 *   arch: string,
 *   kind: UpdateState["kind"],
 *   getMode: () => string,
 *   saveMode: (mode: UpdateState["mode"]) => unknown,
 *   fetchReleases: () => Promise<unknown>,
 *   loadAutoUpdater: () => import("electron-updater").AppUpdater,
 *   loadSquirrel: () => Pick<import("electron").AutoUpdater, "checkForUpdates">,
 *   send: (state: UpdateState) => void,
 *   log: import("./types").Log,
 *   beforeInstall?: () => void,
 *   installFailed?: () => void,
 *   verifier: ReturnType<typeof import("./update-verify.cjs").createReleaseVerifier> | null,
 *   removeFile?: (file: string) => void,
 * }} deps
 */
function createUpdater({
  currentVersion,
  platform,
  arch,
  kind,
  getMode,
  saveMode,
  fetchReleases,
  loadAutoUpdater,
  loadSquirrel,
  send,
  log,
  beforeInstall,
  installFailed,
  verifier,
  removeFile = () => {},
}) {
  /** @type {UpdateState} */
  const state = {
    kind,
    mode: normalizeMode(getMode()),
    currentVersion,
    status: "idle",
    version: null,
    releaseUrl: null,
    progress: null,
    transferred: null,
    total: null,
    bytesPerSecond: null,
    error: null,
  };
  const enabled = kind === "auto" || kind === "manual";
  /** @type {import("electron-updater").AppUpdater | null} */
  let updater = null;
  /** @type {NodeJS.Timeout | null} */
  let timer = null;
  let checkedOnce = false;
  // The release whose signed checksums passed, and whether the downloaded
  // file matched them. Nothing installs until both are set.
  /** @type {Verified | null} */
  let verified = null;
  let downloadVerified = false;
  /** @type {Promise<void> | null} */
  let pendingCheck = null;
  let installing = false;

  /** @param {Partial<UpdateState>} patch */
  function update(patch) {
    Object.assign(state, patch);
    send({ ...state });
  }

  function getUpdater() {
    if (updater) return updater;
    const auto = loadAutoUpdater();
    updater = auto;
    auto.logger = {
      info: (...args) => log("[updater]", ...args),
      warn: (...args) => log("[updater]", ...args),
      error: (...args) => log("[updater]", ...args),
      debug: () => {},
    };
    // Turned on only once the downloaded file is checked. On macOS this also
    // keeps the file away from Squirrel until then.
    auto.autoInstallOnAppQuit = false;
    auto.on("update-available", (info) =>
      update({
        status: auto.autoDownload ? "downloading" : "available",
        version: info.version,
        ...NO_PROGRESS,
        error: null,
      }),
    );
    auto.on("update-not-available", () =>
      update({ status: "up-to-date", error: null }),
    );
    auto.on("download-progress", (progress) =>
      update({ status: "downloading", ...progressPatch(progress) }),
    );
    auto.on("update-downloaded", (info) => {
      pendingCheck = checkDownload(info);
    });
    auto.on("error", (error) => {
      log("[updater] error:", error?.message || String(error));
      update({ status: "error", error: error?.message || String(error) });
      if (!installing) return;
      installing = false;
      installFailed?.();
    });
    return auto;
  }

  /**
   * Lets the checked file install when the app quits. electron-updater only
   * looks at the flag right after the download, which is before our check, so
   * the step it skipped is done here.
   * @param {any} auto
   */
  function installOnQuit(auto) {
    auto.autoInstallOnAppQuit = true;
    if (platform === "darwin") loadSquirrel().checkForUpdates();
    else auto.addQuitHandler();
  }

  /** @param {Download} info */
  async function checkDownload(info) {
    update({ status: "downloading", progress: 100, bytesPerSecond: null });
    try {
      if (!verifier) throw new Error("No update check");
      const name = await verifier.verifyDownload(verified, info);
      log("[updater] download matches the signed checksum of", name);
      downloadVerified = true;
      update({
        status: "downloaded",
        version: info.version,
        progress: 100,
        error: null,
      });
    } catch (error) {
      downloadVerified = false;
      if (updater) updater.autoInstallOnAppQuit = false;
      log("[updater] refused download:", errorMessage(error));
      try {
        removeFile(info?.downloadedFile);
      } catch {
        // Left for electron-updater to replace on the next download.
      }
      update({
        status: "error",
        error: "The downloaded update did not pass the signature check",
      });
      return;
    }
    try {
      installOnQuit(updater);
    } catch (error) {
      log("[updater] will not install on quit:", errorMessage(error));
    }
  }

  async function check() {
    if (!enabled) return { ...state };
    if (["checking", "downloading", "downloaded"].includes(state.status)) {
      return { ...state };
    }
    checkedOnce = true;
    update({ status: "checking", error: null });

    /** @type {Release | null} */
    let release;
    try {
      release = resolveRelease(await fetchReleases(), {
        currentVersion,
        platform,
        arch,
      });
    } catch (error) {
      log("[updater] release lookup failed:", errorMessage(error));
      update({ status: "error", error: errorMessage(error) });
      return { ...state };
    }

    if (!release) {
      update({ status: "up-to-date" });
      return { ...state };
    }

    update({
      kind,
      version: release.version,
      releaseUrl: release.releaseUrl,
    });
    if (kind === "manual") {
      update({ status: "available" });
      return { ...state };
    }

    // The release's signed checksums are checked before electron-updater
    // reads its channel file, which then pins every file by sha512.
    verified = null;
    downloadVerified = false;
    try {
      if (!verifier) throw new Error("No update check");
      verified = await verifier.verifyRelease(release);
    } catch (error) {
      log("[updater] release check failed:", errorMessage(error));
      if (errorCode(error) === "unsigned") {
        // Older releases have no signature: offer the link, never install.
        update({ kind: "manual", status: "available" });
      } else if (
        errorCode(error) === "signature" ||
        errorCode(error) === "mismatch"
      ) {
        // Never installed, but the user still gets a way to the release,
        // built from our repo so a bad lookup can't point it elsewhere.
        update({
          kind: "manual",
          status: "available",
          releaseUrl: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(release.tag)}`,
          error: "The update did not pass the signature check",
        });
      } else {
        // Nothing was checked, such as with no network.
        update({ status: "error", error: errorMessage(error) });
      }
      return { ...state };
    }

    try {
      const auto = getUpdater();
      auto.setFeedURL({ provider: "generic", url: release.feedUrl });
      auto.channel = release.channel;
      auto.allowDowngrade = false;
      auto.autoDownload = state.mode === "automatic";
      const found = await auto.checkForUpdates();
      // A failed download is told through the error event.
      found?.downloadPromise?.catch(() => {});
    } catch (error) {
      log("[updater] check failed:", errorMessage(error));
      update({ status: "error", error: errorMessage(error) });
    }
    return { ...state };
  }

  async function download() {
    if (kind !== "auto" || !verified || state.status !== "available") {
      return { ...state };
    }
    update({ status: "downloading", ...NO_PROGRESS, progress: 0 });
    try {
      await getUpdater().downloadUpdate();
      if (pendingCheck) await pendingCheck;
    } catch (error) {
      log("[updater] download failed:", errorMessage(error));
      update({ status: "error", error: errorMessage(error) });
    }
    return { ...state };
  }

  function install() {
    if (
      kind !== "auto" ||
      !verified ||
      !downloadVerified ||
      state.status !== "downloaded"
    ) {
      return false;
    }
    // The tray keeps windows alive on close, so mark the quit first.
    beforeInstall?.();
    installing = true;
    setImmediate(() => getUpdater().quitAndInstall());
    return true;
  }

  /** @param {string} mode */
  function setMode(mode) {
    if (!isMode(mode)) return { ...state };
    saveMode(mode);
    update({ mode });
    if (updater) updater.autoDownload = mode === "automatic";
    if (mode !== "never" && !checkedOnce) void check();
    return { ...state };
  }

  function start() {
    if (!enabled || timer) return;
    setTimeout(() => {
      if (state.mode !== "never") void check();
    }, FIRST_CHECK_DELAY).unref?.();
    timer = setInterval(() => {
      if (state.mode !== "never") void check();
    }, CHECK_INTERVAL);
    timer.unref?.();
  }

  return {
    getState: () => ({ ...state }),
    check,
    download,
    install,
    setMode,
    start,
  };
}

module.exports = {
  DEFAULT_MODE,
  DOWNLOAD_BASE,
  RELEASES_API,
  channelFile,
  compareVersions,
  createUpdater,
  getInstallKind,
  normalizeMode,
  parseVersion,
  progressPatch,
  resolveRelease,
};
