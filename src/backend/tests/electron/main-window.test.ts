import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import {
  FakeWindow,
  fakeElectron,
  fakeSettings,
  fakeState,
} from "./fake-electron";

const {
  createMainWindow,
  saveWindowPlace,
  desktopUserAgent,
  isExternalLinkUrl,
  isMonitorWindow,
  isOwnPageUrl,
  isPopoutUrl,
  lockDownWebContents,
  sendToPage,
  showMainWindow,
  titleBarVisible,
} = createRequire(import.meta.url)("../../../../electron/main-window.cjs");

function harness(options: {
  state?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  platform?: string;
  isDev?: boolean;
}) {
  const electron = fakeElectron();
  const state = fakeState(options.state);
  const deps = {
    electron,
    state,
    appRoot: "/app",
    isDev: options.isDev ?? false,
    desktopSettings: fakeSettings(options.settings),
    requestHeaders: { attach: vi.fn() },
    embeddedViews: { destroyAll: vi.fn() },
    links: { detach: vi.fn() },
    onHidden: vi.fn(),
    log: vi.fn(),
    platform: options.platform ?? "linux",
    env: {},
  };
  createMainWindow(deps)();
  const window = FakeWindow.made[0];
  return { ...deps, window, contents: window?.webContents };
}

const event = (patch: object = {}) => ({ preventDefault: vi.fn(), ...patch });

describe("the main window", () => {
  it("keeps the page sandboxed", () => {
    const { window } = harness({});
    expect(window.options.webPreferences).toMatchObject({
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    });
    expect(window.loadURL).toHaveBeenCalledWith("app://termix/index.html");
  });

  it("tells the preload script the backend's port", () => {
    const { window } = harness({ state: { backendPort: 40123 } });
    expect(window.options.webPreferences).toMatchObject({
      additionalArguments: ["--termix-backend-port=40123"],
    });
  });

  it("has the login on the first request, before the page loads", () => {
    const { requestHeaders, contents, window } = harness({});
    expect(requestHeaders.attach).toHaveBeenCalledWith(contents.session);
    expect(requestHeaders.attach.mock.invocationCallOrder[0]).toBeLessThan(
      window.loadURL.mock.invocationCallOrder[0],
    );
  });

  it("opens where it was, but only on a screen that is there", () => {
    const place = { x: 40, y: 50, width: 900, height: 700, maximized: true };
    const { window } = harness({ settings: { windowPlace: place } });
    expect(window.options).toMatchObject({ x: 40, y: 50, width: 900 });
    expect(window.maximize).toHaveBeenCalledOnce();
    const away = harness({
      settings: { windowPlace: { ...place, x: 9000, y: 9000 } },
    });
    expect(away.window.options).not.toMatchObject({ x: 9000 });
  });

  const shaped = {
    x: 40,
    y: 50,
    width: 900,
    height: 700,
    maximized: true,
    fullScreen: true,
  };

  it("goes back to full screen", () => {
    const { window } = harness({ settings: { windowPlace: shaped } });
    expect(window.maximize).toHaveBeenCalledOnce();
    expect(window.setFullScreen).toHaveBeenCalledWith(true);
  });

  it("starts in the tray without showing, and keeps the shape it had", () => {
    const { electron, desktopSettings, ...deps } = harness({
      settings: { windowPlace: shaped },
      // macOS: no minimize, the Dock brings it back.
      platform: "darwin",
    });
    FakeWindow.made.length = 0;
    createMainWindow({ electron, desktopSettings, ...deps })({ hidden: true });
    const [window] = FakeWindow.made;
    expect(window.maximize).not.toHaveBeenCalled();
    expect(window.setFullScreen).not.toHaveBeenCalled();

    // Quit from the tray before it was ever shown.
    saveWindowPlace(window, desktopSettings, deps.log);
    expect(desktopSettings.getDesktopSettings().windowPlace).toMatchObject({
      maximized: true,
      fullScreen: true,
    });

    window.emit("focus");
    window.emit("focus");
    expect(window.maximize).toHaveBeenCalledOnce();
    expect(window.setFullScreen).toHaveBeenCalledOnce();
  });

  it("saves its place when Windows shuts down", () => {
    const { window, desktopSettings } = harness({});
    window.emit("session-end");
    expect(desktopSettings.getDesktopSettings().windowPlace).toMatchObject(
      window.getNormalBounds(),
    );
  });

  it("only allows what the page needs", () => {
    const { session } = harness({}).contents;
    const check = session.setPermissionCheckHandler.mock.calls[0][0];
    // The last three are a remote desktop's, in full screen and on monitors.
    for (const permission of [
      "clipboard-read",
      "fullscreen",
      "keyboardLock",
      "window-management",
    ]) {
      expect(check(null, permission)).toBe(true);
    }
    expect(check(null, "media")).toBe(false);
    const request = session.setPermissionRequestHandler.mock.calls[0][0];
    const answer = vi.fn();
    request(null, "geolocation", answer);
    expect(answer).toHaveBeenCalledWith(false);
  });

  describe("the microphone", () => {
    const own = {
      isMainFrame: true,
      requestingUrl: "app://termix/index.html",
    };
    function asked(options: Parameters<typeof harness>[0] = {}) {
      const made = harness(options);
      const { session } = made.contents;
      const check = session.setPermissionCheckHandler.mock.calls[0][0];
      const request = session.setPermissionRequestHandler.mock.calls[0][0];
      const may = (patch: object = {}, from: unknown = made.contents) => {
        const answer = vi.fn();
        request(from, "media", answer, {
          ...own,
          mediaTypes: ["audio"],
          ...patch,
        });
        const checked = check(from, "media", "app://termix", {
          ...own,
          mediaType: "audio",
          ...patch,
        });
        return { checked, answered: answer.mock.calls[0]?.[0] };
      };
      return { ...made, may };
    }

    it("is only for the page itself", () => {
      const { may } = asked();
      expect(may()).toEqual({ checked: true, answered: true });
      const no = { checked: false, answered: false };
      expect(may({ isMainFrame: false })).toEqual(no);
      expect(may({ requestingUrl: "https://evil.example/" })).toEqual(no);
      expect(may({}, {})).toEqual(no);
      expect(may({ mediaType: "video", mediaTypes: ["video"] })).toEqual(no);
      expect(may({ mediaTypes: ["audio", "video"] }).answered).toBe(false);
    });

    it("is off while the app is locked", () => {
      const { may } = asked({ state: { appLock: { isLocked: () => true } } });
      expect(may()).toEqual({ checked: false, answered: false });
    });

    it("asks macOS too", async () => {
      const { may, electron } = asked({ platform: "darwin" });
      const ask = electron.systemPreferences.askForMediaAccess;
      ask.mockResolvedValueOnce(false);
      expect(may().answered).toBeUndefined();
      expect(ask).toHaveBeenCalledExactlyOnceWith("microphone");
    });
  });

  it("opens links in the browser and never in a window of its own", () => {
    const { contents, electron } = harness({});
    expect(contents.openHandler!({ url: "https://termix.site/" })).toEqual({
      action: "deny",
    });
    expect(electron.shell.openExternal).toHaveBeenCalledOnce();
    for (const url of ["file:///etc/passwd", "https://a:b@termix.site/"]) {
      expect(contents.openHandler!({ url })).toEqual({ action: "deny" });
    }
    expect(electron.shell.openExternal).toHaveBeenCalledOnce();
  });

  const popoutUrl =
    "app://termix/index.html?view=terminal&popout=1&hostId=1&sessionId=s";

  it("opens a window of its own only for a moved terminal", () => {
    const { contents } = harness({});
    expect(contents.openHandler!({ url: popoutUrl })).toMatchObject({
      action: "allow",
      overrideBrowserWindowOptions: {
        webPreferences: { sandbox: true, nodeIntegration: false },
      },
    });
    for (const url of [
      "app://termix/index.html",
      "app://termix/index.html?view=terminal",
      "app://termix/index.html?view=files&popout=1",
    ]) {
      expect(contents.openHandler!({ url })).toEqual({ action: "deny" });
    }
    expect(isPopoutUrl("https://evil.example/?view=terminal&popout=1")).toBe(
      false,
    );
  });

  it("opens an empty window for a monitor, without the app's bridge", () => {
    const { contents } = harness({});
    const frameName = "termix-monitor-1766500000000-2";
    const answer = contents.openHandler!({ url: "about:blank", frameName });
    expect(answer).toMatchObject({
      action: "allow",
      overrideBrowserWindowOptions: {
        webPreferences: {
          sandbox: true,
          nodeIntegration: false,
          preload: undefined,
        },
      },
    });
    for (const other of [undefined, "", "x", "termix-monitor-1 x"]) {
      expect(isMonitorWindow("about:blank", other)).toBe(false);
    }
    expect(isMonitorWindow("https://evil.example/", frameName)).toBe(false);
    expect(
      contents.openHandler!({ url: "about:blank", frameName: "x" }),
    ).toEqual({ action: "deny" });

    const monitor = new FakeWindow();
    contents.emit("did-create-window", monitor);
    expect(
      monitor.webContents.openHandler!({ url: "about:blank", frameName }),
    ).toEqual({ action: "deny" });
  });

  it("guards a moved tab's window and ends it with the main one", () => {
    const { contents, window, state } = harness({});
    const popout = new FakeWindow();
    contents.emit("did-create-window", popout);
    expect([...state.popouts]).toEqual([popout]);
    expect(popout.webContents.openHandler!({ url: popoutUrl })).toEqual({
      action: "deny",
    });
    const away = event({ url: "https://x.example/", isMainFrame: true });
    popout.webContents.emit("will-navigate", away);
    expect(away.preventDefault).toHaveBeenCalledOnce();
    const unload = event();
    popout.webContents.emit("will-prevent-unload", unload);
    expect(unload.preventDefault).toHaveBeenCalledOnce();

    window.emit("closed");
    expect(popout.destroy).toHaveBeenCalledOnce();
    expect(state.popouts.size).toBe(0);
  });

  it("forgets a moved tab's window once it closes", () => {
    const { contents, state } = harness({});
    const popout = new FakeWindow();
    contents.emit("did-create-window", popout);
    popout.emit("closed");
    expect(state.popouts.size).toBe(0);
  });

  it.each(["will-navigate", "will-redirect"])("stays on its page: %s", (on) => {
    const { contents } = harness({});
    const own = event({ url: "app://termix/index.html", isMainFrame: true });
    contents.emit(on, own);
    expect(own.preventDefault).not.toHaveBeenCalled();
    const other = event({ url: "https://evil.example/", isMainFrame: true });
    contents.emit(on, other);
    expect(other.preventDefault).toHaveBeenCalledOnce();
    // A linked server's login moves inside its own frame.
    const frame = event({ url: "https://sso.example/", isMainFrame: false });
    contents.emit(on, frame);
    expect(frame.preventDefault).not.toHaveBeenCalled();
  });

  it("closes the web views when the page goes away", () => {
    const { contents, window, embeddedViews, links, state } = harness({});
    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: true,
    });
    expect(embeddedViews.destroyAll).not.toHaveBeenCalled();
    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
    });
    expect(embeddedViews.destroyAll).toHaveBeenCalledOnce();
    // Or a link sent while the page reloads would be lost.
    expect(links.detach).toHaveBeenCalledOnce();
    window.emit("closed");
    expect(embeddedViews.destroyAll).toHaveBeenCalledTimes(2);
    expect(links.detach).toHaveBeenCalledTimes(2);
    expect(state.mainWindow).toBeNull();
  });

  it("hides the app's title bar in full screen", () => {
    const { window, contents, state } = harness({});
    window.fullScreen = true;
    window.emit("enter-full-screen");
    expect(contents.send).toHaveBeenLastCalledWith(
      "title-bar-visible-changed",
      false,
    );
    window.fullScreen = false;
    window.emit("leave-full-screen");
    expect(contents.send).toHaveBeenLastCalledWith(
      "title-bar-visible-changed",
      true,
    );
    expect(titleBarVisible(state, null)).toBe(false);
  });

  it("loads a page that died again, and asks when it keeps dying", async () => {
    const { contents, electron } = harness({});
    const die = (reason = "oom") =>
      contents.emit("render-process-gone", {}, { reason });
    die("clean-exit");
    expect(contents.reload).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) die();
    expect(contents.reload).toHaveBeenCalledTimes(3);
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();

    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
    die();
    await vi.waitFor(() => expect(contents.reload).toHaveBeenCalledTimes(4));
    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 });
    die();
    await vi.waitFor(() => expect(electron.app.quit).toHaveBeenCalledOnce());
  });

  it("gives a moved tab back when its page dies", () => {
    const { contents } = harness({});
    const popout = new FakeWindow();
    contents.emit("did-create-window", popout);
    popout.webContents.emit("render-process-gone", {}, { reason: "crashed" });
    expect(popout.destroy).toHaveBeenCalledOnce();
  });

  it("does not come back by itself after it was closed to the tray", () => {
    vi.useFakeTimers();
    try {
      const { window } = harness({});
      window.hide();
      window.emit("ready-to-show");
      vi.runAllTimers();
      expect(window.show).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves full screen before it goes to the tray on macOS", () => {
    const { window, onHidden } = harness({
      platform: "darwin",
      state: { tray: { isDestroyed: () => false } },
    });
    window.fullScreen = true;
    const close = event();
    window.emit("close", close);
    expect(close.preventDefault).toHaveBeenCalledOnce();
    expect(window.setFullScreen).toHaveBeenCalledWith(false);
    expect(window.hide).toHaveBeenCalledOnce();
    expect(window.setOpacity.mock.calls).toEqual([[0], [1]]);
    expect(onHidden).toHaveBeenCalledOnce();
  });

  it("uses the dev server only in development", () => {
    const { window, contents } = harness({ isDev: true });
    expect(window.loadURL).toHaveBeenCalledWith("http://localhost:5173");
    expect(contents.openDevTools).toHaveBeenCalledOnce();
    expect(harness({}).contents.openDevTools).not.toHaveBeenCalled();
  });
});

describe("helpers", () => {
  it("sends to the page and shows the window only while there is one", () => {
    const { state, window, contents } = harness({});
    window.minimized = true;
    expect(showMainWindow(state)).toBe(true);
    expect(window.restore).toHaveBeenCalledOnce();
    sendToPage(state, "deep-link", 1);
    expect(contents.send).toHaveBeenCalledWith("deep-link", 1);
    window.destroyed = true;
    expect(showMainWindow(state)).toBe(false);
    sendToPage(state, "deep-link", 2);
    expect(contents.send).toHaveBeenCalledOnce();
  });

  it("knows its own page from any other", () => {
    expect(isOwnPageUrl("app://termix/index.html", false)).toBe(true);
    expect(isOwnPageUrl("http://localhost:5173/x", false)).toBe(false);
    expect(isOwnPageUrl("http://localhost:5173/x", true)).toBe(true);
    expect(isOwnPageUrl("http://localhost:5174/", true)).toBe(false);
    expect(isOwnPageUrl("nope", true)).toBe(false);
    expect(isExternalLinkUrl("not a url")).toBe(false);
  });

  it("names itself to servers", () => {
    expect(desktopUserAgent({ getVersion: () => "27.1.0" })).toMatch(
      /^Termix-Desktop\/27\.1\.0 \((Linux|macOS|Windows); Electron\//,
    );
  });

  it("denies webviews and windows for any other contents", () => {
    const { app } = fakeElectron();
    lockDownWebContents(app);
    const { webContents } = new FakeWindow();
    app.emit("web-contents-created", {}, webContents);
    const attach = event();
    webContents.emit("will-attach-webview", attach);
    expect(attach.preventDefault).toHaveBeenCalledOnce();
    expect(webContents.openHandler!({ url: "https://x.example" })).toEqual({
      action: "deny",
    });
  });
});
