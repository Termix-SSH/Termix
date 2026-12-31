import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FakeWindow,
  fakeElectron,
  fakeSettings,
  fakeState,
} from "./fake-electron";

const { registerIpcHandlers } = createRequire(import.meta.url)(
  "../../../../electron/ipc-handlers.cjs",
);

function harness() {
  const electron = fakeElectron();
  const window = new FakeWindow();
  const state = fakeState({ mainWindow: window });
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const add = (channel: string, handler: (...args: unknown[]) => unknown) =>
    handlers.set(channel, handler);
  const deps = {
    desktopSettings: fakeSettings({ keepWebLogins: true }),
    settingsFile: {
      read: vi.fn((): unknown => "saved"),
      write: vi.fn(() => ({ success: true })),
      pickedPaths: vi.fn(),
    },
    embeddedViews: {
      open: vi.fn(),
      setBounds: vi.fn(),
      setVisible: vi.fn(),
      destroy: vi.fn(),
      navigate: vi.fn(),
      signIn: vi.fn(),
      forgetSessions: vi.fn(async (): Promise<unknown> => null),
      forgetKeptLogins: vi.fn(async (): Promise<unknown> => null),
    },
    keptWebLogins: { available: vi.fn(() => true) },
    loginCookies: { clear: vi.fn() },
    backend: { status: vi.fn(() => ({ running: true })) },
    tempFiles: {
      createTempFile: vi.fn(() => ({ tempId: "1", path: "/tmp/1/a" })),
      createTempFolder: vi.fn(() => ({ tempId: "2", path: "/tmp/2/b" })),
      cleanupTempFile: vi.fn(),
      getTempPath: vi.fn((id: string): string | undefined =>
        id === "real" ? path.join(electron.userData, "real") : undefined,
      ),
    },
    secretClipboard: { write: vi.fn(async () => true) },
    linkSchemes: { apply: vi.fn(async () => ({ pickInSystem: false })) },
    links: { attach: vi.fn(), take: vi.fn(() => ["link"]) },
    appTray: { setNoticeText: vi.fn() },
    system: {
      get: vi.fn(() => "features"),
      set: vi.fn(async () => "changed"),
      setTexts: vi.fn(),
      onSignOut: vi.fn(),
      hostShortcuts: { setHosts: vi.fn() },
    },
    localShells: {
      add: vi.fn(async () => ({ id: "user:1" })),
      remove: vi.fn(),
    },
  };
  let updater: Record<string, unknown> | null = null;
  const log = vi.fn();
  registerIpcHandlers({
    electron,
    ipc: { handle: add, on: add },
    state,
    ...deps,
    getUpdater: () => updater,
    logFile: path.join(electron.userData, "termix-main.log"),
    log,
  });
  fs.writeFileSync(path.join(electron.userData, "real"), "x");
  const event = { sender: window.webContents };
  return {
    electron,
    window,
    state,
    log,
    ...deps,
    setUpdater: (next: Record<string, unknown>) => (updater = next),
    call: (channel: string, ...args: unknown[]) =>
      handlers.get(channel)!(event, ...args) as never,
  };
}

let h: ReturnType<typeof harness>;
beforeEach(() => {
  h = harness();
});
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("the window", () => {
  it("says whether the app's title bar shows, for the window that asks", () => {
    expect(h.call("get-title-bar-visible")).toBe(true);
    h.window.fullScreen = true;
    expect(h.call("get-title-bar-visible")).toBe(false);
  });

  it("colors the system's window controls, when there is something to set", () => {
    h.call("set-title-bar-overlay", {});
    expect(h.window.setTitleBarOverlay).not.toHaveBeenCalled();
    h.call("set-title-bar-overlay", { color: "#000000" });
    expect(h.window.setTitleBarOverlay).toHaveBeenCalledWith({
      color: "#000000",
    });
    h.window.setTitleBarOverlay.mockImplementation(() => {
      throw new Error("no overlay");
    });
    expect(() =>
      h.call("set-title-bar-overlay", { color: "#ffffff" }),
    ).not.toThrow();
  });

  it("gives the page the links so far, and sends it later ones", () => {
    expect(h.call("deep-link:take")).toEqual(["link"]);
    h.links.attach.mock.calls[0][0]({ url: "termix://host/1" });
    expect(h.window.webContents.send).toHaveBeenCalledWith("deep-link", {
      url: "termix://host/1",
    });
  });
});

describe("the app", () => {
  it("answers the updater's questions, also when there is no updater", () => {
    expect(h.call("desktop-update-get-state")).toBeNull();
    expect(h.call("desktop-update-check")).toBeNull();
    expect(h.call("desktop-update-download")).toBeNull();
    expect(h.call("desktop-update-install")).toBe(false);
    const setMode = vi.fn(() => "state");
    h.setUpdater({ setMode, install: () => true });
    expect(h.call("desktop-update-set-mode", "never")).toBe("state");
    expect(setMode).toHaveBeenCalledWith("never");
    expect(h.call("desktop-update-install")).toBe(true);
  });

  it("opens the log's folder and says when it could not", async () => {
    expect(await h.call("open-log-folder")).toEqual({ success: true });
    expect(h.electron.shell.openPath).toHaveBeenCalledWith(h.electron.userData);
    h.electron.shell.openPath.mockResolvedValue("no file manager");
    expect(await h.call("open-log-folder")).toEqual({
      success: false,
      error: "no file manager",
    });
  });
});

describe("logins", () => {
  it("signs out everywhere, also when the web views fail", async () => {
    const { cookies } = h.window.webContents.session;
    cookies.get.mockResolvedValue([
      { name: "jwt", domain: "a.example", path: "/", secure: true },
    ] as never);
    h.embeddedViews.forgetSessions.mockImplementation(() => {
      throw new Error("no session");
    });
    await h.call("clear-session-cookies");
    expect(h.loginCookies.clear).toHaveBeenCalledOnce();
    expect(cookies.remove).toHaveBeenCalledWith("https://a.example/", "jwt");
  });

  it("warns when kept web page logins could not be cleared, and stops keeping them", async () => {
    h.embeddedViews.forgetSessions.mockResolvedValue({
      cleared: false,
      saved: false,
    });
    await h.call("clear-session-cookies");
    await settle();
    expect(h.desktopSettings.saveDesktopSettings).toHaveBeenCalledWith({
      keepWebLogins: false,
    });
    expect(h.electron.dialog.showMessageBox).toHaveBeenCalledWith(
      h.window,
      expect.objectContaining({
        type: "warning",
        detail: expect.stringContaining("may still work after a restart"),
      }),
    );
  });

  it("tells the system about links that were turned on", async () => {
    expect(
      await h.call("save-desktop-settings", { openSshLinks: true }),
    ).toEqual({ success: true });
    expect(h.linkSchemes.apply).toHaveBeenCalledExactlyOnceWith({
      openSshLinks: true,
    });
    h.linkSchemes.apply.mockResolvedValue({ pickInSystem: true });
    expect(
      await h.call("save-desktop-settings", { openVncLinks: true }),
    ).toEqual({ success: true, pickInSystem: true });
  });

  it("clears kept web page logins when the setting goes off", async () => {
    await h.call("save-desktop-settings", { keepWebLogins: false });
    expect(h.embeddedViews.forgetKeptLogins).toHaveBeenCalledOnce();
    expect(h.electron.dialog.showMessageBox).not.toHaveBeenCalled();
    await h.call("save-desktop-settings", { closeToTray: false });
    expect(h.embeddedViews.forgetKeptLogins).toHaveBeenCalledOnce();
  });

  it("keeps no web page logins without protected storage", async () => {
    h.keptWebLogins.available.mockReturnValue(false);
    expect(h.call("get-desktop-settings")).toMatchObject({
      keepWebLoginsAvailable: false,
    });
    expect(
      await h.call("save-desktop-settings", { keepWebLogins: true }),
    ).toMatchObject({ success: false });
    expect(h.desktopSettings.saveDesktopSettings).not.toHaveBeenCalled();
  });

  it("only sends the browser to web addresses, on the login's own ports", async () => {
    for (const [url, port, state] of [
      ["file:///etc/passwd", 17832],
      ["https://sso.example/", 22],
      ["https://sso.example/", 17832, "short"],
    ]) {
      expect(
        await h.call("external-browser-login", url, port, state),
      ).toMatchObject({ success: false });
    }
    expect(h.electron.shell.openExternal).not.toHaveBeenCalled();
  });
});

describe("settings", () => {
  it("reads and writes settings.json", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(h.call("get-setting", "copyOnSelect")).toBe("saved");
    h.settingsFile.read.mockImplementation(() => {
      throw new Error("broken");
    });
    expect(h.call("get-setting", "copyOnSelect")).toBeNull();
    h.call("set-setting", "copyOnSelect", "true");
    expect(h.settingsFile.write).toHaveBeenCalledWith("copyOnSelect", "true");
  });

  it("passes the old server address and the tray text on", () => {
    h.desktopSettings.getPreviousServerUrl.mockReturnValue("https://old");
    expect(h.call("get-previous-server-url")).toEqual({
      serverUrl: "https://old",
    });
    h.call("set-tray-notice-text", { title: "a", body: "b" });
    expect(h.appTray.setNoticeText).toHaveBeenCalledWith({
      title: "a",
      body: "b",
    });
  });
});

describe("files", () => {
  it("remembers what was picked in the open dialog", async () => {
    h.electron.dialog.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: ["/usr/bin/editor"],
    });
    await h.call("show-open-dialog", {});
    expect(h.settingsFile.pickedPaths).toHaveBeenCalledWith([
      "/usr/bin/editor",
    ]);
    expect(h.electron.dialog.showOpenDialog).toHaveBeenCalledWith(h.window, {});
  });

  it("downloads only from a plugin's own route on the local backend", () => {
    expect(h.call("download-url", "https://evil.example/x")).toBe(false);
    expect(h.window.webContents.downloadURL).not.toHaveBeenCalled();
    const url =
      "http://127.0.0.1:30001/plugin-api/file-manager/download?_download=abc";
    expect(h.call("download-url", url)).toBe(true);
    expect(h.window.webContents.downloadURL).toHaveBeenCalledWith(url);
  });

  it("makes temp files and answers a failure with its reason", () => {
    const file = { fileName: "a", content: "x", encoding: "utf8" };
    expect(h.call("create-temp-file", file)).toEqual({
      success: true,
      tempId: "1",
      path: "/tmp/1/a",
    });
    expect(
      h.call("create-temp-folder", { folderName: "b", files: [] }),
    ).toMatchObject({ success: true, tempId: "2" });
    h.tempFiles.createTempFile.mockImplementation(() => {
      throw new Error("disk full");
    });
    expect(h.call("create-temp-file", file)).toEqual({
      success: false,
      error: "disk full",
    });
    expect(h.call("cleanup-temp-file", "1")).toEqual({ success: true });
  });

  it("hands a copied password to the part that clears it", async () => {
    await h.call("clipboard-write-secret", "fixture", 30);
    expect(h.secretClipboard.write).toHaveBeenCalledWith("fixture", 30);
  });

  it("puts what is in a temp folder on the clipboard as files", async () => {
    const folder = path.join(h.electron.userData, "copied");
    fs.mkdirSync(path.join(folder, "sub"), { recursive: true });
    fs.writeFileSync(path.join(folder, "a b.txt"), "x");
    h.tempFiles.getTempPath.mockReturnValue(folder);
    expect(await h.call("copy-temp-files", "2")).toEqual({ success: true });
    const [[item]] = h.electron.clipboard.write.mock.calls[0];
    const list = (item.data as Record<string, string>)["text/uri-list"];
    expect(list.split("\r\n").map((url) => fileURLToPath(url))).toEqual([
      path.join(folder, "a b.txt"),
      path.join(folder, "sub"),
    ]);

    h.tempFiles.getTempPath.mockReturnValue(undefined);
    expect(await h.call("copy-temp-files", "gone")).toEqual({
      success: false,
      error: "Temporary files not found",
    });
  });

  it("drags with an icon, because Windows cancels a drag without one", () => {
    const { startDrag } = h.window.webContents;
    expect(h.call("start-drag-to-desktop", { tempId: "gone" })).toEqual({
      success: false,
      error: "Temporary file not found",
    });
    expect(h.call("start-drag-to-desktop", { tempId: "real" })).toEqual({
      success: true,
    });
    const { file, icon } = startDrag.mock.calls[0][0];
    expect(file).toBe(path.join(h.electron.userData, "real"));
    expect(icon.bitmap).toHaveLength(16 * 16 * 4);

    h.call("start-drag-files", ["gone"]);
    expect(startDrag).toHaveBeenCalledOnce();
    h.call("start-drag-files", ["gone", "real"]);
    expect(startDrag).toHaveBeenLastCalledWith(
      expect.objectContaining({ file, files: [file] }),
    );
  });
});

describe("local shells", () => {
  it("adds through the window that asked and removes by id", async () => {
    const { call, localShells } = harness();
    const shell = { name: "Nu", args: "", cwd: "" };
    expect(await call("local-shells-add", shell)).toEqual({ id: "user:1" });
    expect(localShells.add).toHaveBeenCalledWith(expect.anything(), shell);
    call("local-shells-remove", "user:1");
    expect(localShells.remove).toHaveBeenCalledWith("user:1");
  });
});

describe("the system features", () => {
  it("passes the page's asks on, and forgets hosts on sign out", async () => {
    expect(h.call("system-features:get")).toBe("features");
    expect(await h.call("system-features:set", {})).toBe("changed");
    h.call("system-features:hosts", [{ id: 1 }]);
    expect(h.system.hostShortcuts.setHosts).toHaveBeenCalledWith([{ id: 1 }]);
    h.call("system-features:texts", { pinnedHosts: "P" });
    expect(h.system.setTexts).toHaveBeenCalledWith({ pinnedHosts: "P" });
    await h.call("clear-session-cookies");
    expect(h.system.onSignOut).toHaveBeenCalled();
  });
});
