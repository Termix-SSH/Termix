import { EventEmitter } from "node:events";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import {
  FakeTray,
  FakeWindow,
  fakeElectron,
  fakeSettings,
  fakeState,
} from "./fake-electron";

const { closeAction, showTrayNotice } = createRequire(import.meta.url)(
  "../../../../electron/app-quit.cjs",
);
const { createMainWindow } = createRequire(import.meta.url)(
  "../../../../electron/main-window.cjs",
);

const shell = fs.readFileSync(
  new URL(
    "../../../ui/shell/controller/use-tab-persistence.ts",
    import.meta.url,
  ),
  "utf8",
);

function harness(
  active = true,
  hasTray = true,
  platform: { platform: string; env: Record<string, string> } = {
    platform: "win32",
    env: {},
  },
  settings: { closeToTray?: boolean } = {},
) {
  const electron = fakeElectron();
  const { app } = electron;
  const state = fakeState({ tray: hasTray ? new FakeTray(null) : null });
  const desktopSettings = fakeSettings(settings);
  const onHidden = vi.fn();
  createMainWindow({
    electron,
    state,
    appRoot: "/app",
    isDev: false,
    desktopSettings,
    requestHeaders: { attach: vi.fn() },
    embeddedViews: { destroyAll: vi.fn() },
    links: { detach: vi.fn() },
    onHidden,
    log: vi.fn(),
    ...platform,
  })();
  const [window] = FakeWindow.made;
  // As main.cjs does.
  app.on("before-quit", () => {
    state.isQuitting = true;
  });
  const session = {
    type: "terminal",
    terminalRef: { current: { isConnected: () => true } },
  };
  const context = vm.createContext({
    store: { get: () => ({ tabs: active ? [session] : [] }) },
    isSessionTabType: () => true,
  });
  const unload = shell.slice(
    shell.indexOf("    const handleBeforeUnload ="),
    shell.indexOf('    window.addEventListener("beforeunload"'),
  );
  vm.runInContext(
    unload.replace("(event: BeforeUnloadEvent)", "(event)") +
      "\nglobalThis.unload = handleBeforeUnload;",
    context,
  );
  const rendererUnload = () => {
    const event = { preventDefault: vi.fn(), returnValue: undefined };
    context.unload(event);
    return event.preventDefault.mock.calls.length > 0;
  };
  function attemptQuit() {
    app.emit("before-quit");
    const close = { preventDefault: vi.fn() };
    window.emit("close", close);
    if (close.preventDefault.mock.calls.length) return false;
    if (!rendererUnload()) return true;
    const prevented = { preventDefault: vi.fn() };
    window.webContents.emit("will-prevent-unload", prevented);
    return prevented.preventDefault.mock.calls.length > 0;
  }
  return {
    app,
    window,
    rendererUnload,
    attemptQuit,
    onHidden,
    saveDesktopSettings: desktopSettings.saveDesktopSettings,
  };
}

describe("desktop quit with active connections", () => {
  it.each([true, false])(
    "allows explicit quit when the renderer vetoes unloading (tray: %s)",
    (hasTray) => {
      const app = harness(true, hasTray);
      expect(app.attemptQuit()).toBe(true);
      expect(app.window.hide).not.toHaveBeenCalled();
    },
  );
  it("keeps the unload guard during ordinary navigation or reload", () => {
    const app = harness();
    expect(app.rendererUnload()).toBe(true);
    const event = { preventDefault: vi.fn() };
    app.window.webContents.emit("will-prevent-unload", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
  it("continues hiding ordinary window closes in the tray", () => {
    const app = harness();
    const event = { preventDefault: vi.fn() };
    app.window.emit("close", event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(app.window.hide).toHaveBeenCalledOnce();
  });
  it("saves the window place when the window closes", () => {
    const app = harness();
    app.window.emit("close", { preventDefault: vi.fn() });
    expect(app.saveDesktopSettings).toHaveBeenCalledWith({
      windowPlace: {
        x: 1,
        y: 2,
        width: 900,
        height: 700,
        maximized: false,
        fullScreen: false,
      },
    });
  });
  it("quits on close on GNOME, which has no tray to come back from", () => {
    const app = harness(true, true, {
      platform: "linux",
      env: { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
    });
    const event = { preventDefault: vi.fn() };
    app.window.emit("close", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(app.window.hide).not.toHaveBeenCalled();
    expect(app.app.quit).toHaveBeenCalledOnce();
    // The renderer's connection guard must not block this quit.
    const unload = { preventDefault: vi.fn() };
    app.window.webContents.emit("will-prevent-unload", unload);
    expect(unload.preventDefault).toHaveBeenCalledOnce();
  });
  it("quits normally when no connection blocks unloading", () => {
    expect(harness(false).attemptQuit()).toBe(true);
  });
  it("shows the tray notice when closing hides the window", () => {
    const app = harness();
    app.window.emit("close", { preventDefault: vi.fn() });
    expect(app.onHidden).toHaveBeenCalledOnce();
  });
  it("quits on close when Close to tray is off", () => {
    const app = harness(true, true, undefined, { closeToTray: false });
    const event = { preventDefault: vi.fn() };
    app.window.emit("close", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(app.window.hide).not.toHaveBeenCalled();
    expect(app.app.quit).toHaveBeenCalledOnce();
    expect(app.onHidden).not.toHaveBeenCalled();
  });
});

describe("closeAction", () => {
  const base = {
    isQuitting: false,
    hasTray: true,
    platform: "win32",
    env: {},
    closeToTray: undefined as boolean | undefined,
  };
  it("hides to the tray by default", () => {
    expect(closeAction(base)).toBe("hide");
    expect(closeAction({ ...base, closeToTray: true })).toBe("hide");
  });
  it("quits when Close to tray is off", () => {
    expect(closeAction({ ...base, closeToTray: false })).toBe("quit");
  });
  it("lets the window close while quitting or without a tray", () => {
    expect(closeAction({ ...base, isQuitting: true })).toBe("close");
    expect(closeAction({ ...base, hasTray: false })).toBe("close");
  });
});

describe("showTrayNotice", () => {
  const text = { title: "Still running", body: "Quit from the tray" };
  function fakeTray() {
    return Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      displayBalloon: vi.fn(),
    });
  }
  class FakeNotification extends EventEmitter {
    static isSupported = () => true;
    static made: FakeNotification[] = [];
    constructor(readonly options: unknown) {
      super();
      FakeNotification.made.push(this);
    }
    show = vi.fn();
  }

  it("uses the tray balloon on Windows and counts it once it shows", () => {
    const tray = fakeTray();
    const onShown = vi.fn();
    showTrayNotice({
      platform: "win32",
      tray,
      Notification: FakeNotification,
      text,
      onShown,
    });
    expect(tray.displayBalloon).toHaveBeenCalledWith(
      expect.objectContaining({ title: text.title, content: text.body }),
    );
    expect(onShown).not.toHaveBeenCalled();
    tray.emit("balloon-show");
    expect(onShown).toHaveBeenCalledOnce();
  });

  it("does not stack listeners when the balloon never showed", () => {
    const tray = fakeTray();
    const onShown = vi.fn();
    const args = {
      platform: "win32",
      tray,
      Notification: FakeNotification,
      text,
      onShown,
    };
    showTrayNotice(args);
    showTrayNotice(args);
    expect(tray.displayBalloon).toHaveBeenCalledTimes(2);
    tray.emit("balloon-show");
    expect(onShown).toHaveBeenCalledOnce();
  });

  it("uses a notification elsewhere and counts it only when it shows", () => {
    FakeNotification.made = [];
    const onShown = vi.fn();
    showTrayNotice({
      platform: "darwin",
      tray: fakeTray(),
      Notification: FakeNotification,
      text,
      onShown,
    });
    const [notice] = FakeNotification.made;
    expect(notice.show).toHaveBeenCalledOnce();
    expect(onShown).not.toHaveBeenCalled();
    notice.emit("show");
    expect(onShown).toHaveBeenCalledOnce();
  });

  it("waits for the text from the window", () => {
    const tray = fakeTray();
    expect(
      showTrayNotice({
        platform: "win32",
        tray,
        Notification: FakeNotification,
        text: null,
        onShown: vi.fn(),
      }),
    ).toBe(false);
    expect(tray.displayBalloon).not.toHaveBeenCalled();
  });
});

describe("a start in the tray", () => {
  function start(tray: boolean, platform = "win32", desktop = "") {
    const electron = fakeElectron();
    createMainWindow({
      electron,
      state: fakeState({ tray: tray ? new FakeTray(null) : null }),
      appRoot: "/app",
      isDev: false,
      desktopSettings: fakeSettings({}),
      requestHeaders: { attach: vi.fn() },
      embeddedViews: { destroyAll: vi.fn() },
      links: { detach: vi.fn() },
      onHidden: vi.fn(),
      log: vi.fn(),
      platform,
      env: { XDG_CURRENT_DESKTOP: desktop },
    })({ hidden: true });
    return FakeWindow.made.at(-1)!;
  }

  it("shows nothing when the tray can bring it back", () => {
    const window = start(true);
    expect(window.options.show).toBe(false);
    window.emit("ready-to-show");
    expect(window.show).not.toHaveBeenCalled();
  });

  it("minimizes on GNOME, which shows no tray", () => {
    const minimize = vi.fn();
    Object.assign(FakeWindow.prototype, { minimize });
    start(true, "linux", "GNOME");
    expect(minimize).toHaveBeenCalled();
    delete (FakeWindow.prototype as { minimize?: unknown }).minimize;
  });
});
