// Links and .rdp files, and the single running copy of the app that gets them.

const { rdpPath } = require("./connect-request.cjs");
const deepLink = require("./deep-link.cjs");
const { setSchemeHandler } = require("./link-schemes.cjs");
const { showMainWindow } = require("./main-window.cjs");

/**
 * Collects links from the command line and the system from now on.
 * @param {import("electron").App} app
 * @param {import("./types").AppState} state
 * @param {import("./types").LinkOptions} [options]
 */
function collectLinks(app, state, options = {}, argv = process.argv) {
  const links = deepLink.createLinkQueue();
  for (const link of deepLink.linksFromArgv(argv, options)) links.push(link);
  // macOS hands a link over this event, also before ready on a cold start.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    links.push(deepLink.itemFromLink(url, options));
    showMainWindow(state);
  });
  // The same for a .rdp file, the only kind the app is registered for.
  app.on("open-file", (event, file) => {
    event.preventDefault();
    const found = rdpPath(file);
    if (found) links.push(deepLink.itemFromFile(found));
    showMainWindow(state);
  });
  return links;
}

/**
 * False when another copy already runs, which then shows its window.
 * @param {import("electron").App} app
 * @param {import("./types").AppState} state
 * @param {Pick<import("./types").LinkQueue, "push">} links
 * @param {import("./types").LinkOptions} [options]
 */
function isOnlyInstance(app, state, links, options = {}) {
  // App Sandbox denies the singleton socket bind, which reads as a held lock
  // and would quit the app on every launch. macOS reactivates bundled apps
  // anyway.
  if (!process.mas && !app.requestSingleInstanceLock()) return false;
  app.on("second-instance", (_event, argv, folder) => {
    const opened = deepLink.linksFromArgv(argv, { ...options, folder });
    for (const link of opened) links.push(link);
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
    setSchemeHandler(app, deepLink.SCHEME);
  } catch (error) {
    log("Could not register termix:// links:", String(error));
  }
}

module.exports = { collectLinks, isOnlyInstance, registerLinkScheme };
