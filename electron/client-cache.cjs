// Clears what Chromium cached for the page when the app was updated, so an
// old script never runs with a new backend.

const fs = require("fs");
const { errorMessage } = require("./error-text.cjs");

function buildTimestamp() {
  try {
    // Written by the build.
    // @ts-ignore missing from a checkout, the build creates it
    const info = require("./build-info.cjs");
    if (Number.isInteger(info.buildTimestamp)) return info.buildTimestamp;
  } catch {
    // Development runs may not have generated build metadata yet.
  }
  return 0;
}

/**
 * @param {{
 *   app: Pick<import("electron").App, "getVersion">,
 *   session: import("electron").Session,
 *   file: string,
 *   log: import("./types").Log,
 *   current?: number,
 * }} deps
 */
async function clearCacheAfterUpdate({
  app,
  session,
  file,
  log,
  current = buildTimestamp(),
}) {
  let last = 0;
  try {
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Number.isInteger(data.buildTimestamp)) last = data.buildTimestamp;
    }
  } catch (error) {
    log(
      "Failed to read Electron client cache build info:",
      errorMessage(error),
    );
  }
  if (last === current) return;

  /** @type {[string, () => Promise<void>][]} */
  const steps = [
    ["HTTP cache", () => session.clearCache()],
    ["code cache", () => session.clearCodeCaches({ urls: [] })],
    ["auth cache", () => session.clearAuthCache()],
    [
      "storage data",
      () =>
        session.clearStorageData({
          storages: [
            "cookies",
            "filesystem",
            "shadercache",
            "serviceworkers",
            "cachestorage",
          ],
        }),
    ],
  ];
  for (const [label, clear] of steps) {
    try {
      await clear();
    } catch (error) {
      log(`Failed to clear Electron ${label}:`, errorMessage(error));
    }
  }

  const appVersion = app.getVersion();
  try {
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          buildTimestamp: current,
          appVersion,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    log("Electron client cache cleared for build change", {
      from: last,
      to: current,
      appVersion,
    });
  } catch (error) {
    log("Failed to clear Electron client cache:", errorMessage(error));
  }
}

module.exports = { clearCacheAfterUpdate };
