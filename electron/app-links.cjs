// termix:// links and the single running copy of the app that gets them.

const path = require("path");
const deepLink = require("./deep-link.cjs");
const { showMainWindow } = require("./main-window.cjs");

/**
 * Collects links from the command line and the system from now on.
 * @param {import("electron").App} app
 * @param {import("./types").AppState} state
 */
function collectLinks(app, state, argv = process.argv) {
  const links = deepLink.createLinkQueue();
  for (const link of deepLink.linksFromArgv(argv)) links.push(link);
  // macOS hands a link over this event, also before ready on a cold start.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    const link = deepLink.parseLink(url);
    if (link) links.push({ url: link, source: "os-scheme" });
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.show();
    }
  });
  return links;
}

/**
 * False when another copy already runs, which then shows its window.
 * @param {import("electron").App} app
 * @param {import("./types").AppState} state
 * @param {Pick<import("./types").LinkQueue, "push">} links
 */
function isOnlyInstance(app, state, links) {
  // App Sandbox denies the singleton socket bind, which reads as a held lock
  // and would quit the app on every launch. macOS reactivates bundled apps
  // anyway.
  if (!process.mas && !app.requestSingleInstanceLock()) return false;
  app.on("second-instance", (_event, argv) => {
    for (const link of deepLink.linksFromArgv(argv)) links.push(link);
    showMainWindow(state);
  });
  return true;
}

/**
 * Makes termix:// links open this app. Installers register it too.
 * @param {Pick<import("electron").App, "setAsDefaultProtocolClient">} app
 * @param {import("./types").Log} log
 */
function registerLinkScheme(app, log) {
  if (process.mas) return;
  try {
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(deepLink.SCHEME, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    } else {
      app.setAsDefaultProtocolClient(deepLink.SCHEME);
    }
  } catch (error) {
    log("Could not register termix:// links:", String(error));
  }
}

module.exports = { collectLinks, isOnlyInstance, registerLinkScheme };
