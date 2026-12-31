// Which ssh, rdp and vnc links open in Termix. All off at first, so Termix
// takes nothing over from another app until someone turns it on.

const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const SETTING = /** @type {const} */ ({
  ssh: "openSshLinks",
  rdp: "openRdpLinks",
  vnc: "openVncLinks",
});
const SCHEMES = /** @type {import("./types").LinkScheme[]} */ (
  Object.keys(SETTING)
);

/**
 * From a checkout the system has to start Electron with this folder.
 * @param {string} scheme
 * @returns {[string, string?, string[]?]}
 */
function handlerArgs(scheme) {
  return process.defaultApp && process.argv.length >= 2
    ? [scheme, process.execPath, [path.resolve(process.argv[1])]]
    : [scheme];
}

/**
 * @param {Pick<import("electron").App, "setAsDefaultProtocolClient">} app
 * @param {string} scheme
 */
function setSchemeHandler(app, scheme) {
  return app.setAsDefaultProtocolClient(...handlerArgs(scheme));
}

/**
 * Runs an xdg tool, which only this app's own words reach.
 * @param {string[]} args
 * @returns {Promise<string>}
 */
function xdgMime(args) {
  return new Promise((resolve) => {
    execFile("xdg-mime", args, { timeout: 5000 }, (error, stdout) =>
      resolve(error ? "" : String(stdout).trim()),
    );
  });
}

/**
 * Takes the lines that make `desktopFile` the app for a kind of link out of
 * a mimeapps.list. xdg-mime can set one but not unset it.
 * @param {string} text
 * @param {string} mime
 * @param {string} desktopFile
 */
function withoutHandler(text, mime, desktopFile) {
  return text
    .split("\n")
    .flatMap((line) => {
      if (!line.startsWith(`${mime}=`)) return [line];
      const left = line
        .slice(mime.length + 1)
        .split(";")
        .filter((name) => name.trim() && name.trim() !== desktopFile);
      return left.length ? [`${mime}=${left.join(";")};`] : [];
    })
    .join("\n");
}

/**
 * @param {object} deps
 * @param {import("electron").App} deps.app
 * @param {import("./types").DesktopSettingsStore} deps.desktopSettings
 * @param {string} deps.settingsFile Remembers who had the links before.
 * @param {import("./types").Log} deps.log
 */
function createLinkSchemes({ app, desktopSettings, settingsFile, log }) {
  // The Mac App Store sandbox and Flatpak don't let an app pick itself.
  const systemOnly = () =>
    !!process.mas || !!process.env.FLATPAK_ID || !!process.env.SNAP;

  /** @returns {Record<string, { ours: string, before: string }>} */
  function remembered() {
    try {
      const saved = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      return {};
    }
  }

  /** @param {import("./types").LinkScheme} scheme */
  async function turnOn(scheme) {
    const mime = `x-scheme-handler/${scheme}`;
    const linux = process.platform === "linux";
    const before = linux ? await xdgMime(["query", "default", mime]) : "";
    if (!setSchemeHandler(app, scheme)) return false;
    if (!linux) return true;
    const ours = await xdgMime(["query", "default", mime]);
    if (ours && ours !== before) {
      const saved = { ...remembered(), [scheme]: { ours, before } };
      fs.writeFileSync(settingsFile, JSON.stringify(saved), { mode: 0o600 });
    }
    return true;
  }

  /** @param {import("./types").LinkScheme} scheme */
  async function turnOff(scheme) {
    if (process.platform !== "linux") {
      app.removeAsDefaultProtocolClient(...handlerArgs(scheme));
      return;
    }
    const mime = `x-scheme-handler/${scheme}`;
    const saved = remembered()[scheme];
    if (typeof saved?.ours !== "string") return;
    // Someone picked another app since, so there is nothing to give back.
    if ((await xdgMime(["query", "default", mime])) !== saved.ours) return;
    if (/^[\w.@-]+\.desktop$/.test(String(saved.before))) {
      await xdgMime(["default", saved.before, mime]);
      return;
    }
    const config =
      process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
    const list = path.join(config, "mimeapps.list");
    const text = fs.readFileSync(list, "utf8");
    fs.writeFileSync(list, withoutHandler(text, mime, saved.ours));
  }

  return {
    /** @param {import("./types").LinkScheme} scheme */
    opens(scheme) {
      return desktopSettings.getDesktopSettings()[SETTING[scheme]] === true;
    },
    /**
     * Tells the system about settings that were just saved.
     * @param {Partial<import("./types").DesktopSettings>} changed
     */
    async apply(changed) {
      let pickInSystem = false;
      for (const scheme of SCHEMES) {
        const on = changed[SETTING[scheme]];
        if (on === undefined) continue;
        if (systemOnly()) {
          pickInSystem ||= on;
          continue;
        }
        try {
          if (!on) await turnOff(scheme);
          else if (!(await turnOn(scheme))) pickInSystem = true;
        } catch (error) {
          pickInSystem ||= on;
          log(`Could not change ${scheme} links:`, String(error));
        }
      }
      return { pickInSystem };
    },
  };
}

module.exports = { setSchemeHandler, createLinkSchemes, withoutHandler };
