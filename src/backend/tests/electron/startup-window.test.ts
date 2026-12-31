import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FakeTray,
  FakeWindow,
  fakeElectron,
  type FakeElectron,
} from "./fake-electron";

const electronDir = path.resolve("electron");
const nodeRequire = createRequire(path.join(electronDir, "main.cjs"));

/** Runs an electron/ file that loads Electron itself, with a fake one. */
function load(
  name: string,
  electron: FakeElectron,
  modules: Record<string, unknown> = {},
  fakeProcess: unknown = process,
) {
  const file = path.join(electronDir, name);
  const module = { exports: {} as Record<string, unknown> };
  vm.compileFunction(
    fs.readFileSync(file, "utf8"),
    ["require", "module", "exports", "__dirname", "process"],
    { filename: file },
  )(
    (id: string) =>
      id === "electron" ? electron : (modules[id] ?? nodeRequire(id)),
    module,
    module.exports,
    electronDir,
    fakeProcess,
  );
  return module.exports;
}

/** Starts the real main.cjs. Its backend and the page are held or fake. */
function startApp(options: { packaged?: boolean; second?: boolean } = {}) {
  const electron = fakeElectron();
  electron.app.isPackaged = options.packaged ?? true;
  let ready = () => {};
  electron.app.whenReady.mockReturnValue(
    new Promise((resolve) => (ready = resolve)),
  );
  electron.app.requestSingleInstanceLock.mockReturnValue(!options.second);
  const migrateFileStorage = vi.fn(async () => {});

  const backend = {
    start: vi.fn(() => new Promise<boolean>(() => {})),
    holdQuit: vi.fn(),
    status: vi.fn(),
  };
  const services = {
    ...nodeRequire("./local-services.cjs"),
    createBackendService: vi.fn(() => backend),
    findBackendPort: vi.fn(async () => 30007),
  };
  const updater = { start: vi.fn() };
  const startAppUpdater = vi.fn(() => updater);
  const exit = vi.fn(() => {
    throw new Error("exit");
  });
  const fakeProcess = Object.assign(new EventEmitter(), {
    env: {},
    argv: [],
    platform: "linux",
    arch: "x64",
    cwd: () => "/dev-root",
    exit,
  });
  const run = () =>
    load(
      "main.cjs",
      electron,
      {
        "./desktop-settings.cjs": load("desktop-settings.cjs", electron),
        "./local-services.cjs": services,
        "./storage-migrate.cjs": { migrateFileStorage },
        "./update-service.cjs": { startAppUpdater },
      },
      fakeProcess,
    );
  return {
    electron,
    backend,
    services,
    migrateFileStorage,
    startAppUpdater,
    exit,
    run,
    ready,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("the desktop app's start", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const window of FakeWindow.made) window.destroyed = true;
  });

  it("opens the window while the backend is still starting", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const app = startApp();
    const { run, ready, backend, electron, startAppUpdater } = app;
    run();
    // Chromium takes these only before it starts.
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalled();
    expect(electron.app.commandLine.appendSwitch).toHaveBeenCalled();
    expect(electron.ipcMain.handle.mock.calls.length).toBeGreaterThan(20);

    // The Dock icon must not open a window yet.
    electron.app.emit("activate");
    await settle();
    expect(FakeWindow.made).toHaveLength(0);
    expect(backend.start).not.toHaveBeenCalled();

    ready();
    await settle();
    expect(backend.start).toHaveBeenCalledOnce();
    expect(FakeWindow.made).toHaveLength(1);
    expect(FakeWindow.made[0].options.webPreferences).toMatchObject({
      additionalArguments: ["--termix-backend-port=30007"],
    });
    expect(electron.session.fromPartition).toHaveBeenCalledWith(
      "persist:termix",
    );
    // Settings of versions that used file:// come over first, read from disk.
    expect(app.migrateFileStorage).toHaveBeenCalledWith(
      expect.objectContaining({
        storageDir: path.join(
          electron.userData,
          "Partitions/termix/Local Storage/leveldb",
        ),
      }),
    );
    expect(FakeTray.made).toHaveLength(1);
    expect(startAppUpdater).toHaveBeenCalledOnce();

    // After that the Dock icon opens one again.
    FakeWindow.made[0].destroyed = true;
    electron.app.emit("activate");
    expect(FakeWindow.made).toHaveLength(2);
  });

  it("quits when a copy already runs, before anything of it starts", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { run, exit, electron, backend } = startApp({ second: true });
    expect(run).toThrow("exit");
    expect(exit).toHaveBeenCalledWith(0);
    expect(electron.app.quit).toHaveBeenCalledOnce();
    expect(electron.ipcMain.handle).not.toHaveBeenCalled();
    expect(backend.start).not.toHaveBeenCalled();
  });

  it("says why and quits when the start fails before a window", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { run, ready, electron, services } = startApp();
    services.findBackendPort.mockRejectedValue(new Error("no network stack"));
    run();
    ready();
    await settle();
    expect(electron.dialog.showErrorBox).toHaveBeenCalledWith(
      "Termix could not start",
      expect.stringContaining("no network stack"),
    );
    expect(electron.app.quit).toHaveBeenCalledOnce();
  });

  it("leaves the backend to the dev runner in development", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { run, ready, backend, services } = startApp({ packaged: false });
    run();
    ready();
    await settle();
    expect(services.findBackendPort).not.toHaveBeenCalled();
    expect(backend.start).not.toHaveBeenCalled();
    expect(FakeWindow.made[0].loadURL).toHaveBeenCalledWith(
      "http://localhost:5173",
    );
  });

  it("stays in the tray, and waits for the backend to stop on quit", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { run, ready, electron, backend } = startApp();
    run();
    ready();
    await settle();
    electron.app.emit("window-all-closed");
    expect(electron.app.quit).not.toHaveBeenCalled();
    FakeTray.made[0].destroyed = true;
    electron.app.emit("window-all-closed");
    expect(electron.app.quit).toHaveBeenCalledOnce();

    const event = { preventDefault: vi.fn() };
    electron.app.emit("before-quit");
    electron.app.emit("will-quit", event);
    expect(backend.holdQuit).toHaveBeenCalledWith(event);
  });
});
