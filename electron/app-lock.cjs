// The app lock. Main decides: while it is on, every window but the lock
// window is hidden, main refuses what the page asks for, and the page's
// requests wait. What is already open stays open, so sessions keep running.
// It covers a screen nobody watches. It does not protect the disk.

const {
  createAppLockStore,
  hashPin,
  isPin,
  pinMatches,
  waitAfter,
} = require("./app-lock-store.cjs");
const { DEFAULT_LOOK } = require("./app-lock-look.cjs");
const { createHello } = require("./app-lock-hello.cjs");
const { createAppLockWindow } = require("./app-lock-window.cjs");
const { askToStartOver } = require("./start-over.cjs");

const CHECK_EVERY_MS = 5000;
// More than a page ever has open; the rest are refused.
const MAX_HELD = 1000;

/**
 * Time that can't be turned back: the clock can be changed by hand, and the
 * other one may stand still while the computer sleeps.
 */
function stopwatch() {
  let wall = Date.now();
  let steady = performance.now();
  return {
    restart() {
      wall = Date.now();
      steady = performance.now();
    },
    elapsed: () => Math.max(Date.now() - wall, performance.now() - steady),
  };
}

/**
 * @param {{
 *   electron: Pick<import("./types").ElectronModule, "app" | "BrowserWindow" | "ipcMain" | "powerMonitor" | "safeStorage" | "session" | "systemPreferences">,
 *   state: import("./types").AppState,
 *   file: string,
 *   dataDir: string,
 *   appRoot: string,
 *   desktopSettings: Pick<import("./types").DesktopSettingsStore, "getDesktopSettings">,
 *   links: Pick<import("./types").LinkQueue, "hold" | "release">,
 *   onTurned: () => void,
 *   onLocked?: (locked: boolean) => void,
 *   log: import("./types").Log,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createAppLock({
  electron,
  state,
  file,
  dataDir,
  appRoot,
  desktopSettings,
  links,
  onTurned,
  onLocked,
  log,
  platform = process.platform,
}) {
  const { app, BrowserWindow, powerMonitor, safeStorage, systemPreferences } =
    electron;
  const store = createAppLockStore({ file, safeStorage });
  const hello = createHello();
  const idle = stopwatch();

  /** @type {import("./types").AppLockRecord | null} */
  let record = null;
  /** On, but its file can't be read: only starting over gets past it. */
  let broken = false;
  let locked = false;
  let checking = false;
  /** Set after the right PIN, while Windows Hello is being set up. */
  let addingHello = false;
  let look = DEFAULT_LOOK;
  let steadyWait = 0;

  /** @type {Set<import("electron").BrowserWindow>} */
  const hidden = new Set();
  /** @type {Set<() => void>} */
  const afterUnlock = new Set();
  /** @type {((answer: { cancel?: boolean }) => void)[]} */
  let held = [];

  const lockWindow = createAppLockWindow({
    electron,
    state,
    appRoot,
    desktopSettings,
    platform,
    log,
    getColors: () => look.colors,
    actions: {
      "lock-page:state": pageState,
      "lock-page:pin": unlockWithPin,
      "lock-page:touch-id": unlockWithTouchId,
      "lock-page:hello-ask": askHello,
      "lock-page:hello-unlock": unlockWithHello,
      "lock-page:hello-created": helloCreated,
      "lock-page:start-over": startOver,
    },
  });

  function save() {
    if (record) store.save(record);
  }

  // Windows.

  /** @param {import("electron").BrowserWindow} window */
  function hideWindow(window) {
    if (!locked || window.isDestroyed() || lockWindow.is(window)) return;
    if (window.isVisible() || window.isMinimized()) hidden.add(window);
    window.webContents.closeDevTools();
    // A full screen window on macOS leaves its black space behind when it is
    // hidden, so it goes back to a normal one first, unseen.
    if (platform === "darwin" && window.isFullScreen()) {
      window.setOpacity(0);
      window.once("leave-full-screen", () => {
        if (window.isDestroyed()) return;
        window.hide();
        window.setOpacity(1);
        if (!locked) window.show();
      });
      window.setFullScreen(false);
      return;
    }
    window.hide();
  }

  /** @param {import("electron").BrowserWindow} window */
  function watchWindow(window) {
    window.on("show", () => hideWindow(window));
    // A new one shows before anybody can listen for it.
    if (locked) setImmediate(() => hideWindow(window));
  }

  // Locking and opening.

  /** @param {boolean} [quiet] no lock window yet, for a start in the tray */
  function lock(quiet = false) {
    if (locked || (!record && !broken)) return false;
    locked = true;
    links.hold();
    for (const window of BrowserWindow.getAllWindows()) hideWindow(window);
    if (!quiet) lockWindow.show();
    onLocked?.(true);
    log("[lock] locked");
    return true;
  }

  function open() {
    if (!locked) return;
    locked = false;
    addingHello = false;
    idle.restart();
    const waiting = held;
    held = [];
    for (const answer of waiting) answer({});
    for (const window of hidden) if (!window.isDestroyed()) window.show();
    hidden.clear();
    const actions = [...afterUnlock];
    afterUnlock.clear();
    for (const action of actions) action();
    lockWindow.destroy();
    links.release();
    onLocked?.(false);
    log("[lock] unlocked");
  }

  function checkIdle() {
    if (!record?.delay || locked) return;
    if (idle.elapsed() >= record.delay * 60_000) lock();
  }

  function onSystemEvent() {
    if (record?.onSleep) lock();
  }

  // The PIN.

  /** Milliseconds until the next try, 0 when it may be now. */
  function waitLeft() {
    if (!record) return 0;
    const wait = waitAfter(record.fails);
    // A clock set back must not make the wait longer than it ever was.
    const byClock = Math.min(record.waitUntil - Date.now(), wait);
    return Math.max(0, byClock, steadyWait - performance.now());
  }

  /**
   * One check at a time, so tries can't be run side by side.
   * @param {unknown} pin
   * @returns {Promise<import("./types").PinResult>}
   */
  async function checkPin(pin) {
    if (!record) return { ok: false, reason: "broken" };
    const left = waitLeft();
    if (left > 0) return { ok: false, reason: "wait", waitMs: left };
    if (checking) return { ok: false, reason: "busy" };
    checking = true;
    try {
      // Counted before it is checked, so quitting in between saves no try.
      const { fails } = record;
      record.fails = fails + 1;
      const wait = waitAfter(record.fails);
      record.waitUntil = wait ? Date.now() + wait : 0;
      save();
      if (typeof pin === "string" && (await pinMatches(pin, record.pin))) {
        record.fails = 0;
        record.waitUntil = 0;
        steadyWait = 0;
        save();
        return { ok: true };
      }
      steadyWait = wait ? performance.now() + wait : 0;
      return wait
        ? { ok: false, reason: "wait", waitMs: wait }
        : { ok: false, reason: "wrong" };
    } finally {
      checking = false;
    }
  }

  // What the lock window asks for. Its page only shows things: each of these
  // checks for itself.

  const canTouchId = () =>
    platform === "darwin" && systemPreferences.canPromptTouchID();

  function pageState() {
    return {
      look,
      broken,
      waitMs: waitLeft(),
      touchId: !broken && record?.biometrics === true && canTouchId(),
      hello:
        !broken && platform === "win32" && record?.biometrics === true
          ? record.helloKey !== null
          : false,
    };
  }

  /** @param {string} pin */
  async function unlockWithPin(pin) {
    if (!locked) return { ok: false, reason: "busy" };
    const result = await checkPin(pin);
    if (!result.ok || !locked) return result;
    // Windows only makes a Hello key from a window of ours, so it happens
    // here, the first time the PIN is right after the setting was turned on.
    if (platform === "win32" && record?.biometrics && !record.helloKey) {
      addingHello = true;
      return { ok: true, createHello: hello.askCreate() };
    }
    open();
    return result;
  }

  /** @param {any} answer null when Windows Hello isn't there or said no */
  function helloCreated(answer) {
    if (!addingHello || !record) return;
    addingHello = false;
    try {
      if (answer) {
        record.helloKey = hello.finishCreate(answer);
        save();
      }
    } catch (error) {
      log("[lock] could not add Windows Hello:", String(error));
    }
    open();
  }

  async function unlockWithTouchId() {
    if (!locked || broken || !record?.biometrics || !canTouchId()) return false;
    try {
      await systemPreferences.promptTouchID(look.texts.touchIdReason);
    } catch {
      return false;
    }
    if (!record?.biometrics) return false;
    open();
    return true;
  }

  function askHello() {
    return locked && record?.biometrics && record.helloKey
      ? hello.askUnlock(record.helloKey)
      : null;
  }

  /** @param {any} answer */
  function unlockWithHello(answer) {
    if (!locked || !record?.biometrics || !record.helloKey) return false;
    try {
      if (!hello.finishUnlock(record.helloKey, answer)) return false;
    } catch (error) {
      log("[lock] Windows Hello answer refused:", String(error));
      return false;
    }
    open();
    return true;
  }

  function startOver() {
    if (!locked) return false;
    try {
      askToStartOver(dataDir);
    } catch (error) {
      log("[lock] could not start over:", String(error));
      return false;
    }
    state.isQuitting = true;
    app.relaunch(
      process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined,
    );
    app.quit();
    return true;
  }

  // What the app's page asks for, through the IPC guard, never while locked.

  function settings() {
    return {
      on: record !== null,
      delay: record?.delay ?? 5,
      onSleep: record?.onSleep ?? true,
      biometrics: record?.biometrics ?? false,
      touchId: canTouchId(),
    };
  }

  return {
    isLocked: () => locked,
    lock,
    show: lockWindow.show,
    toggle: lockWindow.toggle,
    settings,

    /** Reads the file, and locks when the lock is on. Call it once ready. */
    start({ quiet = false } = {}) {
      try {
        record = store.load();
        look = record?.look ?? DEFAULT_LOOK;
      } catch (error) {
        broken = true;
        log("[lock] could not read the app lock:", String(error));
      }
      powerMonitor.on("suspend", onSystemEvent);
      powerMonitor.on("resume", onSystemEvent);
      powerMonitor.on("lock-screen", onSystemEvent);
      setInterval(checkIdle, CHECK_EVERY_MS).unref();
      lock(quiet);
    },

    /** Watches every window and page made from now on. */
    watch() {
      app.on("browser-window-created", (_event, window) => watchWindow(window));
      app.on("web-contents-created", (_event, contents) => {
        // Two events, since typing inside a frame only gives the second.
        contents.on("input-event", idle.restart);
        contents.on("before-input-event", idle.restart);
      });
    },

    /**
     * Runs it now, or once the app is open again.
     * @param {() => void} action
     * @param {{ quiet?: boolean }} [options] quiet waits without asking
     */
    whenOpen(action, { quiet = false } = {}) {
      if (!locked) {
        action();
        return;
      }
      afterUnlock.add(action);
      if (!quiet) lockWindow.show();
    },

    /**
     * Holds the page's new requests while locked, so nothing answers it.
     * They go out after, which the page sees as one slow answer.
     * @param {Pick<import("electron").Session, "webRequest">} session
     */
    holdRequests({ webRequest }) {
      webRequest.onBeforeRequest(
        { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
        (_details, callback) => {
          if (!locked) callback({});
          else if (held.length < MAX_HELD) held.push(callback);
          else callback({ cancel: true });
        },
      );
    },

    /**
     * Turns the lock on, or changes the PIN when it is on already.
     * @param {string} next
     * @param {string | undefined} current
     * @returns {Promise<import("./types").PinResult>}
     */
    async setPin(next, current) {
      if (!isPin(next)) return { ok: false, reason: "bad" };
      if (record) {
        const result = await checkPin(current);
        if (!result.ok) return result;
      }
      const pin = await hashPin(next);
      const turnedOn = record === null;
      record = record
        ? { ...record, pin }
        : {
            pin,
            delay: 5,
            onSleep: true,
            biometrics: false,
            helloKey: null,
            fails: 0,
            waitUntil: 0,
            look: look === DEFAULT_LOOK ? null : look,
          };
      save();
      idle.restart();
      if (turnedOn) onTurned();
      return { ok: true };
    },

    /** @param {string} pin */
    async turnOff(pin) {
      const result = await checkPin(pin);
      // It may have locked during the check, and then it stays on.
      if (locked) return { ok: false, reason: "busy" };
      if (result.ok) {
        store.remove();
        record = null;
        onTurned();
      }
      return result;
    },

    /** @param {Partial<Pick<import("./types").AppLockRecord, "delay" | "onSleep" | "biometrics">>} choices */
    choose(choices) {
      if (!record) return settings();
      Object.assign(record, choices);
      if (!record.biometrics) record.helloKey = null;
      save();
      idle.restart();
      return settings();
    },

    /** @param {import("./types").AppLockLook} next */
    setLook(next) {
      if (JSON.stringify(next) === JSON.stringify(look)) return;
      look = next;
      if (record) {
        record.look = next;
        save();
      }
    },
  };
}

module.exports = { createAppLock };
