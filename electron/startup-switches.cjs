// Chromium switches and GPU policy. All of it has to happen before ready.

const { selectLinuxPasswordStore } = require("./linux-password-store.cjs");
const { forcedScaleFactor } = require("./linux-scale.cjs");
const { hardwareAccelerationOff, watchGpuCrashes } = require("./gpu.cjs");
const { isInsecureModeEnabled } = require("./certificates.cjs");

/**
 * @param {{
 *   app: import("electron").App,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings" | "saveDesktopSettings">,
 *   log: import("./types").Log,
 *   platform?: string,
 *   env?: NodeJS.ProcessEnv,
 * }} deps
 */
function applyStartupSwitches({
  app,
  desktopSettings,
  log,
  platform = process.platform,
  env = process.env,
}) {
  if (platform === "linux") {
    app.commandLine.appendSwitch("--ozone-platform-hint=auto");
    app.commandLine.appendSwitch("--enable-features=VaapiVideoDecoder");

    const scaleFactor = forcedScaleFactor(env);
    if (scaleFactor) {
      app.commandLine.appendSwitch("--force-device-scale-factor", scaleFactor);
    }

    const passwordStore = selectLinuxPasswordStore(app.commandLine, env);
    if (passwordStore) {
      log(
        `[safeStorage] Selected the ${passwordStore} password store for this desktop.`,
      );
    }
  }

  if (hardwareAccelerationOff(env, desktopSettings.getDesktopSettings())) {
    app.disableHardwareAcceleration();
  } else {
    watchGpuCrashes(app, {
      save: (settings) => desktopSettings.saveDesktopSettings(settings),
      log,
    });
  }

  if (isInsecureModeEnabled()) {
    log(
      "[security] ENABLE_INSECURE_MODE is enabled; TLS certificate validation is disabled.",
    );
    app.commandLine.appendSwitch("--ignore-certificate-errors");
    app.commandLine.appendSwitch("--ignore-ssl-errors");
    app.commandLine.appendSwitch("--ignore-certificate-errors-spki-list");
  }

  app.commandLine.appendSwitch("--enable-features=NetworkService");
}

module.exports = { applyStartupSwitches };
