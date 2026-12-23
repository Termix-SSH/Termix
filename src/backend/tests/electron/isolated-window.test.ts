import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
const { acceptedCertificate, createIsolatedWindows } = createRequire(
  import.meta.url,
)("../../../../electron/isolated-window.cjs");
const created: FakeWindow[] = [];
class FakeWindow extends EventEmitter {
  options: Record<string, unknown>;
  destroyed = false;
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: {},
    setWindowOpenHandler: vi.fn(),
  });
  setMenu = vi.fn();
  loadURL = vi.fn().mockResolvedValue(undefined);
  constructor(options: Record<string, unknown>) {
    super();
    this.options = options;
    created.push(this);
  }
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
}
let main: FakeWindow;
type TestSession = EventEmitter & {
  setPermissionRequestHandler: ReturnType<typeof vi.fn>;
  setPermissionCheckHandler: ReturnType<typeof vi.fn>;
  webRequest: { onBeforeRequest: ReturnType<typeof vi.fn> };
  clearStorageData: ReturnType<typeof vi.fn>;
  clearCache: ReturnType<typeof vi.fn>;
  closeAllConnections: ReturnType<typeof vi.fn>;
};
let sessions: TestSession[];
let fromPartition: ReturnType<typeof vi.fn>;
let manager: ReturnType<typeof createIsolatedWindows>;
beforeEach(() => {
  created.length = 0;
  sessions = [];
  main = new FakeWindow({});
  created.length = 0;
  fromPartition = vi.fn(() => {
    const session = Object.assign(new EventEmitter(), {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      webRequest: { onBeforeRequest: vi.fn() },
      clearStorageData: vi.fn().mockResolvedValue(undefined),
      clearCache: vi.fn().mockResolvedValue(undefined),
      closeAllConnections: vi.fn().mockResolvedValue(undefined),
    });
    sessions.push(session);
    return session;
  });
  manager = createIsolatedWindows({
    BrowserWindow: FakeWindow,
    session: { fromPartition },
    getMainWindow: () => main,
  });
});
describe("isolated windows", () => {
  it("creates unique non-persistent sessions without preload or Node privileges", async () => {
    await manager.open({ url: "https://service.test" });
    await manager.open({ url: "https://service.test" });
    expect(fromPartition.mock.calls[0][0]).not.toBe(
      fromPartition.mock.calls[1][0],
    );
    expect(fromPartition.mock.calls[0][0]).not.toMatch(/^persist:/);
    expect(created[0].options.webPreferences).toEqual({
      session: sessions[0],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
      disableBlinkFeatures: "Auxclick",
    });
  });
  it("uses a plugin partition core derived", async () => {
    const partition = `plugin-window-${"a".repeat(64)}`;
    await manager.open({ url: "https://service.test", partition });
    expect(fromPartition.mock.calls[0][0]).toBe(partition);
  });
  it("refuses any other partition name", async () => {
    for (const partition of ["embedded-login-a", "fixed", "persist:termix"]) {
      await expect(
        manager.open({ url: "https://service.test", partition }),
      ).rejects.toThrow();
    }
    expect(fromPartition).not.toHaveBeenCalled();
  });
  it("rejects non-web destinations before creating a session", async () => {
    for (const url of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://user:secret@service.test",
    ]) {
      await expect(manager.open({ url })).rejects.toThrow();
    }
    expect(fromPartition).not.toHaveBeenCalled();
  });
  it("refuses when there is no window to attach to", async () => {
    manager = createIsolatedWindows({
      BrowserWindow: FakeWindow,
      session: { fromPartition },
      getMainWindow: () => null,
    });
    await expect(manager.open({ url: "https://service.test" })).rejects.toThrow(
      /No window/,
    );
    expect(fromPartition).not.toHaveBeenCalled();
  });
  it("keeps login popups in the same isolated session and blocks native-protocol navigation", async () => {
    await manager.open({ url: "https://service.test" });
    const win = created[0],
      open = win.webContents.setWindowOpenHandler.mock.calls[0][0];
    expect(
      open({ url: "https://login.test" }).overrideBrowserWindowOptions
        .webPreferences.session,
    ).toBe(sessions[0]);
    expect(open({ url: "file:///tmp/secret" }).action).toBe("deny");
    const navigation = { url: "file:///tmp/secret", preventDefault: vi.fn() };
    win.webContents.emit("will-redirect", navigation);
    expect(navigation.preventDefault).toHaveBeenCalled();
    const callback = vi.fn();
    sessions[0].webRequest.onBeforeRequest.mock.calls[0][0](
      { url: "file:///tmp/secret" },
      callback,
    );
    expect(callback).toHaveBeenCalledWith({ cancel: true });
  });
  it("limits invalid certificates to the opted-in origin, including its port", async () => {
    await manager.open({
      url: "https://service.test:8443",
      ignoreCert: true,
    });
    const e = { preventDefault: vi.fn() },
      callback = vi.fn();
    expect(
      manager.handleCertificateError(
        e,
        created[0].webContents,
        "https://service.test:8443/path",
        callback,
      ),
    ).toBe(true);
    expect(callback).toHaveBeenLastCalledWith(true);
    manager.handleCertificateError(
      e,
      created[0].webContents,
      "https://service.test:9443",
      callback,
    );
    expect(callback).toHaveBeenLastCalledWith(false);
    expect(
      manager.handleCertificateError(
        e,
        main.webContents,
        "https://service.test:8443",
        callback,
      ),
    ).toBe(false);
  });
  it("accepts one certificate only, at the page's own origin", async () => {
    const hex = "ab".repeat(32);
    const pinned = hex.toUpperCase().match(/../g)!.join(":");
    const shown = acceptedCertificate(pinned);
    expect(shown).toBe(`sha256/${Buffer.from(hex, "hex").toString("base64")}`);
    await manager.open({
      url: "https://service.test:8443",
      certificate: pinned,
    });
    const ask = (url: string, certificate?: unknown) => {
      const callback = vi.fn();
      manager.handleCertificateError(
        { preventDefault: vi.fn() },
        created[0].webContents,
        url,
        callback,
        certificate,
      );
      return callback.mock.calls[0][0];
    };
    expect(ask("https://service.test:8443/x", { fingerprint: shown })).toBe(
      true,
    );
    expect(ask("https://service.test:9443/", { fingerprint: shown })).toBe(
      false,
    );
    expect(
      ask("https://service.test:8443/x", { fingerprint: "sha256/other" }),
    ).toBe(false);
    expect(ask("https://service.test:8443/x")).toBe(false);
  });
  it("trusts nothing for a fingerprint it can't read", async () => {
    for (const bad of [null, 5, "", "AB:CD", "zz".repeat(32)]) {
      expect(acceptedCertificate(bad)).toBeNull();
    }
    await manager.open({ url: "https://service.test", certificate: "AB:CD" });
    const callback = vi.fn();
    manager.handleCertificateError(
      { preventDefault: vi.fn() },
      created[0].webContents,
      "https://service.test/",
      callback,
      { fingerprint: null },
    );
    expect(callback).toHaveBeenCalledWith(false);
  });
  it("downloads only when asked to", async () => {
    await manager.open({ url: "https://service.test" });
    await manager.open({ url: "https://service.test", downloads: true });
    expect(sessions.map((s) => s.listenerCount("will-download"))).toEqual([
      1, 0,
    ]);
  });
  it("closes login popups and clears session data when the endpoint closes", async () => {
    await manager.open({ url: "https://service.test" });
    const root = created[0],
      popup = new FakeWindow({});
    root.webContents.emit("did-create-window", popup);
    root.destroy();
    expect(popup.isDestroyed()).toBe(true);
    expect(sessions[0].clearStorageData).toHaveBeenCalledOnce();
    expect(sessions[0].closeAllConnections).toHaveBeenCalledOnce();
  });
});
