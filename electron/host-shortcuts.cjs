// Pinned and recent hosts in the Windows jump list and the macOS Dock menu.
// The page sends the names it may see; they go away on sign out, while the app
// is locked, and when the setting is off.

const { SCHEME } = require("./deep-link.cjs");

const MAX_PINNED = 8;
const MAX_RECENT = 8;
const MAX_NAME = 80;

/**
 * @param {unknown} hosts
 * @returns {import("./types").HostShortcut[]}
 */
function cleanHosts(hosts) {
  if (!Array.isArray(hosts)) return [];
  const seen = new Set();
  const found = [];
  let pinned = 0;
  let recent = 0;
  for (const host of hosts) {
    const id = Number(host?.id);
    const name =
      typeof host?.name === "string"
        ? host.name
            .replace(/[\u0000-\u001f\u007f]+/g, " ")
            .trim()
            .slice(0, MAX_NAME)
        : "";
    if (!Number.isSafeInteger(id) || id <= 0 || !name || seen.has(id)) continue;
    const isPinned = host.pinned === true;
    if (isPinned ? pinned >= MAX_PINNED : recent >= MAX_RECENT) continue;
    if (isPinned) pinned++;
    else recent++;
    seen.add(id);
    found.push({ id, name, pinned: isPinned });
  }
  return found;
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "Menu">,
 *   state: import("./types").AppState,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings">,
 *   getTexts: () => import("./types").SystemTexts | null,
 *   open: (link: import("./types").LinkItem) => void,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 *   execPath?: string,
 * }} deps
 */
function createHostShortcuts({
  electron: { app, Menu },
  state,
  desktopSettings,
  getTexts,
  open,
  log,
  platform = process.platform,
  execPath = process.execPath,
}) {
  /** @type {import("./types").HostShortcut[]} */
  let hosts = [];
  /** @type {"jumpList" | "dock" | null} */
  const kind =
    platform === "win32" ? "jumpList" : platform === "darwin" ? "dock" : null;

  const visible = () =>
    desktopSettings.getDesktopSettings().hostShortcuts &&
    state.appLock?.isLocked() !== true;

  function groups() {
    const texts = getTexts();
    const shown = visible() ? hosts : [];
    return [
      {
        name: texts?.pinnedHosts || "Pinned",
        hosts: shown.filter((host) => host.pinned),
      },
      {
        name: texts?.recentHosts || "Recent",
        hosts: shown.filter((host) => !host.pinned),
      },
    ].filter((group) => group.hosts.length > 0);
  }

  function applyJumpList() {
    // Windows refuses the whole list when it holds one the person removed.
    const removed = new Set(
      app.getJumpListSettings().removedItems.map((item) => item.args),
    );
    const categories = groups()
      .map((group) => ({
        type: /** @type {const} */ ("custom"),
        name: group.name,
        items: group.hosts
          .filter((host) => !removed.has(`--host=${host.id}`))
          .map((host) => ({
            type: /** @type {const} */ ("task"),
            title: host.name,
            program: execPath,
            args: `--host=${host.id}`,
            iconPath: execPath,
            iconIndex: 0,
          })),
      }))
      .filter((category) => category.items.length > 0);
    const result = app.setJumpList(categories.length ? categories : null);
    if (result && result !== "ok") log("Jump list not set:", result);
  }

  function applyDockMenu() {
    const template = groups().flatMap((group, index) => [
      ...(index ? [{ type: /** @type {const} */ ("separator") }] : []),
      { label: group.name, enabled: false },
      ...group.hosts.map((host) => ({
        label: host.name,
        // The command line kind: chosen here, so it opens without asking.
        click: () =>
          open({
            url: `${SCHEME}://host/${host.id}`,
            source: "command-line",
          }),
      })),
    ]);
    app.dock?.setMenu(Menu.buildFromTemplate(template));
  }

  function apply() {
    try {
      if (kind === "jumpList") applyJumpList();
      else if (kind === "dock") applyDockMenu();
    } catch (error) {
      log("Could not set the host shortcuts:", String(error));
    }
  }

  return {
    kind,
    apply,
    /** @param {unknown} next */
    setHosts(next) {
      hosts = cleanHosts(next);
      apply();
    },
    clear() {
      hosts = [];
      apply();
    },
    /** The jump list outlives the app, which starts locked again. */
    onQuit() {
      if (!state.appLock?.settings().on) return;
      hosts = [];
      apply();
    },
  };
}

module.exports = { createHostShortcuts, cleanHosts };
