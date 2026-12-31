// Start at login. Windows and macOS keep it in the system, Linux in an
// autostart file, and a Flatpak asks the background portal to write that file.
// What is reported is what the system has, so a switch turned off there shows.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const HIDDEN_ARG = "--hidden";
const FLATPAK_ID = "com.karmaa.termix";
// The portal answers the call before the file is written.
const PORTAL_WAIT_MS = 10_000;
const PORTAL_CHECK_MS = 250;

/** @param {string} value an argument of a desktop entry's Exec line */
function quoteExec(value) {
  // A single % starts a field code, such as %u for a link.
  const text = value.replace(/%/g, "%%");
  if (/^[\w@%+=:,./-]+$/.test(text)) return text;
  return `"${text.replace(/(["\\`$])/g, "\\$1").replace(/\\/g, "\\\\")}"`;
}

/** @param {string[]} command */
function desktopEntry(command) {
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Name=Termix",
    `Exec=${command.map(quoteExec).join(" ")}`,
    "Icon=termix",
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");
}

/**
 * Desktops turn an entry off by editing it rather than removing it.
 * @param {string} entry
 */
function entryDisabled(entry) {
  return /^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/m.test(entry);
}

/** @param {string[]} values */
const variantList = (values) =>
  `<[${values.map((value) => `'${value.replace(/[\\']/g, "\\$&")}'`).join(", ")}]>`;

/**
 * @param {boolean} on
 * @param {boolean} inTray
 */
function portalArgs(on, inTray) {
  const command = ["run.sh", ...(inTray ? [HIDDEN_ARG] : [])];
  return [
    "call",
    "--session",
    "--dest",
    "org.freedesktop.portal.Desktop",
    "--object-path",
    "/org/freedesktop/portal/desktop",
    "--method",
    "org.freedesktop.portal.Background.RequestBackground",
    "",
    `{'autostart': <${on}>, 'commandline': ${variantList(command)}}`,
  ];
}

/**
 * @param {{
 *   app: Pick<import("electron").App, "getLoginItemSettings" | "setLoginItemSettings" | "isPackaged">,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 *   env?: NodeJS.ProcessEnv,
 *   execPath?: string,
 *   home?: string,
 *   run?: (file: string, args: string[]) => Promise<void>,
 *   portalWaitMs?: number,
 * }} deps
 */
function createLoginStart({
  app,
  log,
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
  home = os.homedir(),
  run = (file, args) =>
    new Promise((resolve, reject) => {
      execFile(file, args, { timeout: PORTAL_WAIT_MS }, (error) =>
        error ? reject(error) : resolve(),
      );
    }),
  portalWaitMs = PORTAL_WAIT_MS,
}) {
  const flatpak = platform === "linux" && !!env.FLATPAK_ID;
  // Flatpak points XDG_CONFIG_HOME into its own folder; the entry is not there.
  const autostartDir = path.join(
    flatpak
      ? path.join(home, ".config")
      : env.XDG_CONFIG_HOME || path.join(home, ".config"),
    "autostart",
  );
  const entryFile = path.join(
    autostartDir,
    flatpak ? `${FLATPAK_ID}.desktop` : "termix.desktop",
  );

  /** @returns {string | null} */
  function readEntry() {
    try {
      return fs.readFileSync(entryFile, "utf8");
    } catch {
      return null;
    }
  }

  /** @param {boolean} inTray */
  const windowsArgs = (inTray) => (inTray ? [HIDDEN_ARG] : []);

  /**
   * @param {boolean} inTray what was last chosen
   * @returns {{ on: boolean, blocked: "system" | "approval" | null }}
   */
  function read(inTray) {
    if (platform === "linux") {
      const entry = readEntry();
      if (entry === null) return { on: false, blocked: null };
      return entryDisabled(entry)
        ? { on: false, blocked: "system" }
        : { on: true, blocked: null };
    }
    const item = app.getLoginItemSettings(
      platform === "win32" ? { args: windowsArgs(inTray) } : undefined,
    );
    if (platform === "darwin") {
      if (item.status === "requires-approval") {
        return { on: false, blocked: "approval" };
      }
      return { on: item.openAtLogin, blocked: null };
    }
    // Task Manager and Settings turn it off without removing the entry.
    if (item.openAtLogin && !item.executableWillLaunchAtLogin) {
      return { on: false, blocked: "system" };
    }
    return { on: item.openAtLogin, blocked: null };
  }

  /**
   * @param {boolean} on
   * @param {boolean} inTray
   */
  async function write(on, inTray) {
    if (flatpak) {
      await run("gdbus", portalArgs(on, inTray));
      const end = Date.now() + portalWaitMs;
      while (Date.now() < end) {
        const entry = readEntry();
        const written = entry !== null && !entryDisabled(entry);
        if (written === on && (!on || entry?.includes(HIDDEN_ARG) === inTray)) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, PORTAL_CHECK_MS));
      }
      log("The background portal did not change the autostart entry");
      return;
    }
    if (platform === "linux") {
      if (!on) {
        fs.rmSync(entryFile, { force: true });
        return;
      }
      const program = env.APPIMAGE || execPath;
      fs.mkdirSync(autostartDir, { recursive: true });
      fs.writeFileSync(
        entryFile,
        desktopEntry([program, ...(inTray ? [HIDDEN_ARG] : [])]),
      );
      return;
    }
    app.setLoginItemSettings({
      openAtLogin: on,
      ...(platform === "win32"
        ? { args: windowsArgs(inTray), enabled: on }
        : {}),
    });
  }

  return {
    // A dev run would register the bare Electron binary.
    supported: app.isPackaged,
    read,
    write,

    /**
     * Whether this start was the login's, and should stay out of the way.
     * @param {boolean} inTray
     * @param {string[]} argv
     */
    startsHidden(inTray, argv) {
      if (platform !== "darwin") return argv.includes(HIDDEN_ARG);
      // macOS passes no arguments to a login item.
      return inTray && app.getLoginItemSettings().wasOpenedAtLogin === true;
    },
  };
}

module.exports = {
  createLoginStart,
  desktopEntry,
  entryDisabled,
  portalArgs,
  quoteExec,
  HIDDEN_ARG,
};
