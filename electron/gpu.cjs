// Hardware acceleration is on unless ELECTRON_DISABLE_GPU=1 or the desktop
// setting turns it off. A GPU process that keeps crashing turns the setting
// off for the next start; Chromium already falls back to software for the
// rest of this run.

const { errorMessage } = require("./error-text.cjs");

const CRASH_REASONS = new Set([
  "crashed",
  "abnormal-exit",
  "oom",
  "launch-failed",
  "integrity-failure",
]);
const CRASH_LIMIT = 2;

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ hardwareAcceleration?: boolean } | null} [settings]
 */
function hardwareAccelerationOff(env, settings) {
  return (
    env.ELECTRON_DISABLE_GPU === "1" ||
    (settings && settings.hardwareAcceleration === false)
  );
}

/**
 * @param {Pick<import("electron").App, "on">} app
 * @param {{ save: (settings: { hardwareAcceleration: boolean }) => unknown, log: import("./types").Log }} deps
 */
function watchGpuCrashes(app, { save, log }) {
  let crashes = 0;
  let saved = false;
  app.on("child-process-gone", (_event, details) => {
    if (!details || details.type !== "GPU") return;
    if (!CRASH_REASONS.has(details.reason)) return;
    crashes++;
    log(`[gpu] GPU process gone (${details.reason}), ${crashes} time(s)`);
    if (crashes < CRASH_LIMIT || saved) return;
    saved = true;
    try {
      save({ hardwareAcceleration: false });
      log("[gpu] Hardware acceleration turned off for the next start");
    } catch (error) {
      log("[gpu] Could not save the GPU setting:", errorMessage(error));
    }
  });
}

module.exports = { hardwareAccelerationOff, watchGpuCrashes, CRASH_LIMIT };
