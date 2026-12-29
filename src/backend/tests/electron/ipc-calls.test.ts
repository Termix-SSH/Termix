import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { fakeElectron, fakeSettings, fakeState } from "./fake-electron";

const require = createRequire(import.meta.url);
const { createIpcGuard } = require("../../../../electron/ipc-guard.cjs");
const { IPC_ARGS } = require("../../../../electron/ipc-args.cjs");
const {
  registerIpcHandlers,
} = require("../../../../electron/ipc-handlers.cjs");
const {
  createAppLockWindow,
} = require("../../../../electron/app-lock-window.cjs");
const { HELLO_ORIGIN } = require("../../../../electron/app-lock-hello.cjs");

type Call = (...args: unknown[]) => unknown;

const REFUSED = "refused";
const LONG = "x".repeat(20_000);

/**
 * Every call that takes arguments, with bad ones, and what the handler gets
 * for them: nothing at all, or only the parts that are fine. A new call has to
 * be added here.
 */
const BAD_ARGUMENTS: Record<string, [bad: unknown[], got: unknown]> = {
  "app-lock:set-pin": [[1234], REFUSED],
  "app-lock:turn-off": [[LONG], REFUSED],
  "app-lock:choose": [[{ delay: -1, onSleep: "no", x: 1 }], [{}]],
  "app-lock:look": [[{ texts: {}, colors: {} }], REFUSED],
  "embedded-view-open": [[{ id: "../a", url: "https://a.test" }], REFUSED],
  "embedded-view-bounds": [["a/b", {}], REFUSED],
  "embedded-view-visible": [
    ["v1", "yes"],
    ["v1", false],
  ],
  "embedded-view-close": [[{}], REFUSED],
  "embedded-view-navigate": [
    ["v1", "https://evil.test"],
    ["v1", "back"],
  ],
  "embedded-view-sign-in": [["v1", "root", { a: 1 }], REFUSED],
  "set-title-bar-overlay": [[{ color: "url(x)" }], REFUSED],
  "external-browser-login": [
    ["https://a.test", "80; x"],
    ["https://a.test", -1],
  ],
  "proxy-sign-in": [[["https://a.test"]], REFUSED],
  "set-sign-in-server": [[{ url: 1 }], REFUSED],
  "save-desktop-settings": [[[1]], REFUSED],
  "set-tray-notice-text": [[{ title: 1, body: "b" }], REFUSED],
  "system-features:set": [
    [{ startAtLogin: "yes", other: true, quickTerminalKeys: LONG }],
    [{ quickTerminalKeys: LONG.slice(0, 64) }],
  ],
  "system-features:hosts": [["all"], [[]]],
  "system-features:texts": [
    [{ lockedAlertTitle: 1, other: "x" }],
    [
      {
        lockedAlertTitle: "",
        lockedAlertBody: "",
        pinnedHosts: "",
        recentHosts: "",
      },
    ],
  ],
  "desktop-update-set-mode": [["sometimes"], REFUSED],
  "get-setting": [["__proto__"], REFUSED],
  "set-setting": [["constructor", 1], REFUSED],
  "clipboard-write-text": [[null], [""]],
  "clipboard-write-secret": [
    ["a", -5],
    ["a", 0],
  ],
  "download-url": [[{ url: "https://a.test" }], REFUSED],
  "show-save-dialog": [["/etc"], REFUSED],
  "show-open-dialog": [
    [{ properties: ["openFile", "other"], extra: 1 }],
    [{ properties: ["openFile"] }],
  ],
  "create-temp-file": [[{ fileName: "a", encoding: "hex" }], REFUSED],
  "create-temp-folder": [[{ files: "all" }], REFUSED],
  "start-drag-to-desktop": [[{ tempId: "../../x" }], REFUSED],
  "start-drag-files": [[["1-a", "/etc/passwd"]], REFUSED],
  "cleanup-temp-file": [["../../x"], REFUSED],
  "copy-temp-files": [["/etc"], REFUSED],
  "local-shells-add": [[{ args: ["-c"] }], REFUSED],
  "local-shells-remove": [["default"], REFUSED],
};

const BAD_LOCK_ARGUMENTS: typeof BAD_ARGUMENTS = {
  "lock-page:pin": [[["1", "2"]], REFUSED],
  "lock-page:hello-unlock": [["answer"], REFUSED],
  "lock-page:hello-created": [[[1]], REFUSED],
};

/** The real channels behind the real guard, with a spy for each handler. */
function appCalls() {
  const calls = new Map<string, Call>();
  const handlers = new Map<string, ReturnType<typeof vi.fn>>();
  const mainFrame = { url: "app://termix/index.html" };
  const contents = { mainFrame };
  let locked = false;
  const add = (channel: string, call: Call) => calls.set(channel, call);
  const guard = createIpcGuard({
    ipcMain: { handle: add, on: add },
    getMainWindow: () => ({ webContents: contents, isDestroyed: () => false }),
    isAppUrl: (url: string) => url.startsWith("app://termix/"),
    isLocked: () => locked,
    args: IPC_ARGS,
  });
  const spied =
    (register: (channel: string, handler: Call) => void) =>
    (channel: string, handler: Call) => {
      const spy = vi.fn();
      // The guard asks how many arguments a handler takes.
      Object.defineProperty(spy, "length", { value: handler.length });
      handlers.set(channel, spy);
      register(channel, spy);
    };
  registerIpcHandlers({
    electron: fakeElectron(),
    ipc: { handle: spied(guard.handle), on: spied(guard.on) },
  });
  return { calls, handlers, contents, mainFrame, lock: () => (locked = true) };
}

const ACTIONS = [
  "state",
  "pin",
  "touch-id",
  "hello-ask",
  "hello-unlock",
  "hello-created",
  "start-over",
].map((name) => `lock-page:${name}`);

/** The lock window's own channels, with the window open. */
function lockCalls() {
  const calls = new Map<string, Call>();
  const handlers = new Map(ACTIONS.map((name) => [name, vi.fn()]));
  const electron = fakeElectron();
  const session = {
    protocol: { handle: vi.fn() },
    webRequest: { onBeforeRequest: vi.fn() },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  };
  const window = createAppLockWindow({
    electron: {
      ...electron,
      ipcMain: {
        handle: (channel: string, call: Call) => calls.set(channel, call),
        on: vi.fn(),
      },
      session: { fromPartition: () => session },
    },
    state: fakeState(),
    appRoot: "/app",
    desktopSettings: fakeSettings({}),
    getColors: () => ({ background: "#000000", text: "#ffffff" }),
    actions: Object.fromEntries(handlers),
    log: vi.fn(),
    platform: "linux",
  });
  window.show();
  const [made] = electron.BrowserWindow.getAllWindows().slice(-1);
  const contents = made.webContents;
  contents.mainFrame.url = `${HELLO_ORIGIN}/`;
  return { calls, handlers, contents, mainFrame: contents.mainFrame };
}

/** One way messages are dropped in silence, the rest throw. */
function attempt(call: Call | undefined, event: unknown, args: unknown[] = []) {
  try {
    call?.(event, ...args);
  } catch {
    // Refused.
  }
}

describe.each([
  { name: "the app's page", setup: appCalls, bad: BAD_ARGUMENTS },
  { name: "the lock page", setup: lockCalls, bad: BAD_LOCK_ARGUMENTS },
])("every IPC call of $name", ({ setup, bad }) => {
  it("answers its own page and nobody else", () => {
    const { calls, handlers, contents, mainFrame } = setup();
    expect(calls.size).toBeGreaterThan(5);
    expect([...calls.keys()]).toEqual([...handlers.keys()]);
    const own = { sender: contents, senderFrame: mainFrame };
    const page = mainFrame.url;
    for (const [channel, handler] of handlers) {
      const call = calls.get(channel);
      attempt(call, { sender: { mainFrame }, senderFrame: mainFrame });
      attempt(call, { sender: contents, senderFrame: { url: page } });
      attempt(call, { sender: contents, senderFrame: null });
      mainFrame.url = "https://evil.test/";
      attempt(call, own);
      mainFrame.url = page;
      expect(handler, channel).not.toHaveBeenCalled();
      if (!bad[channel]) attempt(call, own);
      expect(handler, channel).toHaveBeenCalledTimes(bad[channel] ? 0 : 1);
    }
  });

  it("checks what it is given", () => {
    const { calls, handlers, contents, mainFrame } = setup();
    const own = { sender: contents, senderFrame: mainFrame };
    for (const [channel, handler] of handlers) {
      // One that takes nothing gets nothing.
      const [args, got] = bad[channel] ?? [["extra", { a: 1 }], []];
      attempt(calls.get(channel), own, args);
      const given = handler.mock.calls[0];
      // The first argument of the app's handlers is the event.
      const seen = given?.[0] === own ? given.slice(1) : given;
      expect(seen ?? REFUSED, channel).toEqual(got);
    }
  });
});

describe("IPC calls", () => {
  it("lists every one that takes arguments, and no other", () => {
    expect(Object.keys(BAD_ARGUMENTS).sort()).toEqual(
      Object.keys(IPC_ARGS).sort(),
    );
    const { handlers } = appCalls();
    for (const channel of Object.keys(IPC_ARGS)) {
      expect([...handlers.keys()]).toContain(channel);
    }
  });

  it("refuses every call of the app while it is locked", () => {
    const { calls, handlers, contents, mainFrame, lock } = appCalls();
    lock();
    for (const [channel, handler] of handlers) {
      attempt(calls.get(channel), { sender: contents, senderFrame: mainFrame });
      expect(handler, channel).not.toHaveBeenCalled();
    }
  });
});
