import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import {
  fakeElectron,
  fakeSettings,
  fakeState,
  FakeWindow,
} from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  createSystemFeatures,
} = require("../../../../electron/system-features.cjs");
const {
  createHostShortcuts,
  cleanHosts,
} = require("../../../../electron/host-shortcuts.cjs");
const {
  createGlobalHotkey,
  isAccelerator,
} = require("../../../../electron/global-hotkey.cjs");

const HOSTS = [
  { id: 1, name: "web\n1", pinned: true },
  { id: 2, name: "db", pinned: false },
  { id: 2, name: "again", pinned: false },
  { id: -1, name: "bad", pinned: false },
  { id: 3, name: "", pinned: false },
];

function electronWith(removed: string[] = []) {
  const electron = fakeElectron();
  Object.assign(electron.app, {
    getJumpListSettings: () => ({
      removedItems: removed.map((args) => ({ args })),
    }),
    setJumpList: vi.fn(() => "ok"),
    dock: { setMenu: vi.fn() },
    hide: vi.fn(),
    focus: vi.fn(),
  });
  return electron as typeof electron & {
    app: {
      setJumpList: ReturnType<typeof vi.fn>;
      dock: { setMenu: ReturnType<typeof vi.fn> };
      hide: ReturnType<typeof vi.fn>;
    };
  };
}

function shortcuts({
  platform = "win32",
  locked = false,
  saved = { hostShortcuts: true } as Record<string, unknown>,
  removed = [] as string[],
} = {}) {
  const electron = electronWith(removed);
  const state = fakeState({
    appLock: {
      isLocked: () => locked,
      settings: () => ({ on: true }),
    },
  });
  const open = vi.fn();
  const made = createHostShortcuts({
    electron,
    state,
    desktopSettings: fakeSettings(saved),
    getTexts: () => null,
    open,
    log: vi.fn(),
    platform,
    execPath: "C:\\Termix\\Termix.exe",
  });
  return { electron, made, open };
}

describe("host shortcuts", () => {
  it("drops what is no host", () => {
    expect(cleanHosts(HOSTS)).toEqual([
      { id: 1, name: "web 1", pinned: true },
      { id: 2, name: "db", pinned: false },
    ]);
    expect(cleanHosts("x")).toEqual([]);
  });

  it("fills the Windows jump list without what the person removed", () => {
    const { electron, made } = shortcuts({ removed: ["--host=2"] });
    made.setHosts(HOSTS);
    const [categories] = electron.app.setJumpList.mock.lastCall!;
    expect(categories).toEqual([
      {
        type: "custom",
        name: "Pinned",
        items: [
          expect.objectContaining({
            type: "task",
            title: "web 1",
            args: "--host=1",
          }),
        ],
      },
    ]);
    made.clear();
    expect(electron.app.setJumpList).toHaveBeenLastCalledWith(null);
  });

  it("is empty while locked, when off and after quitting with a lock", () => {
    for (const options of [{ locked: true }, { saved: {} }]) {
      const { electron, made } = shortcuts(options);
      made.setHosts(HOSTS);
      expect(electron.app.setJumpList).toHaveBeenLastCalledWith(null);
    }
    const { electron, made } = shortcuts();
    made.setHosts(HOSTS);
    made.onQuit();
    expect(electron.app.setJumpList).toHaveBeenLastCalledWith(null);
  });

  it("fills the Dock menu, which opens a host without asking", () => {
    const { electron, made, open } = shortcuts({ platform: "darwin" });
    made.setHosts(HOSTS);
    const [menu] = electron.app.dock.setMenu.mock.lastCall!;
    expect(menu.map((item: { label?: string }) => item.label)).toEqual([
      "Pinned",
      "web 1",
      undefined,
      "Recent",
      "db",
    ]);
    menu[1].click();
    expect(open).toHaveBeenCalledWith({
      url: "termix://host/1",
      source: "command-line",
    });
  });

  it("has nowhere to go on Linux", () => {
    const { electron, made } = shortcuts({ platform: "linux" });
    expect(made.kind).toBeNull();
    made.setHosts(HOSTS);
    expect(electron.app.setJumpList).not.toHaveBeenCalled();
  });
});

function hotkey({
  keys = "Control+Alt+T",
  platform = "win32",
  env = {} as Record<string, string>,
  window = new FakeWindow() as FakeWindow | null,
} = {}) {
  const electron = electronWith();
  const state = fakeState({ mainWindow: window });
  const open = vi.fn();
  const createWindow = vi.fn();
  const made = createGlobalHotkey({
    electron,
    state,
    desktopSettings: fakeSettings({ quickTerminalKeys: keys }),
    createWindow,
    open,
    log: vi.fn(),
    platform,
    env,
  });
  return { electron, made, open, createWindow, window };
}

describe("the global shortcut", () => {
  it("takes keys that stay out of normal typing", () => {
    for (const keys of ["Control+Alt+T", "Super+`", "F12", "Shift+F1"]) {
      expect(isAccelerator(keys), keys).toBe(true);
    }
    for (const keys of ["", "T", "Shift+T", "Control", "Ctrl+Alt+Nope", 4]) {
      expect(isAccelerator(keys), String(keys)).toBe(false);
    }
  });

  it("is off until set, and says when another app holds the keys", () => {
    const off = hotkey({ keys: "" });
    expect(off.made.apply()).toBe("off");
    expect(off.electron.globalShortcut.register).not.toHaveBeenCalled();

    const taken = hotkey();
    taken.electron.globalShortcut.register.mockReturnValue(false);
    expect(taken.made.apply()).toBe("taken");
    expect(hotkey().made.apply()).toBe("on");
  });

  it("brings up a terminal, then puts the window away", () => {
    const window = new FakeWindow();
    window.visible = false;
    const made = hotkey({ window });
    Object.assign(window, { isFocused: () => true });
    made.made.press();
    expect(made.open).toHaveBeenCalledWith({ action: "terminal" });
    expect(window.visible).toBe(true);
    made.made.press();
    expect(window.visible).toBe(false);
    expect(made.open).toHaveBeenCalledOnce();
  });

  it("minimizes where there is no tray, and hides the app on macOS", () => {
    const gnome = hotkey({
      platform: "linux",
      env: { XDG_CURRENT_DESKTOP: "GNOME" },
    });
    const minimize = vi.fn();
    Object.assign(gnome.window!, { isFocused: () => true, minimize });
    gnome.made.press();
    expect(minimize).toHaveBeenCalled();

    const mac = hotkey({ platform: "darwin" });
    Object.assign(mac.window!, { isFocused: () => true });
    mac.made.press();
    expect(mac.electron.app.hide).toHaveBeenCalled();
  });

  it("opens a window when none is left", () => {
    const made = hotkey({ window: null });
    made.made.press();
    expect(made.createWindow).toHaveBeenCalled();
  });
});

function features(saved: Record<string, unknown> = {}) {
  const electron = electronWith();
  const desktopSettings = fakeSettings({
    systemNotifications: true,
    hostShortcuts: true,
    quickTerminalKeys: "",
    startInTray: false,
    ...saved,
  });
  const links = { push: vi.fn() };
  Object.assign(electron.app, {
    getLoginItemSettings: vi.fn(() => ({
      openAtLogin: false,
      executableWillLaunchAtLogin: false,
    })),
    setLoginItemSettings: vi.fn(),
  });
  const system = createSystemFeatures({
    electron,
    state: fakeState(),
    desktopSettings,
    links,
    createWindow: vi.fn(),
    icon: "/icon.png",
    log: vi.fn(),
    platform: "win32",
  });
  return { electron, system, desktopSettings, links };
}

describe("the system features the page changes", () => {
  it("reports and saves each switch", async () => {
    const { system, desktopSettings } = features();
    system.start();
    expect(system.get()).toMatchObject({
      notifications: { supported: false, on: true },
      startAtLogin: { supported: true, on: false, inTray: false },
      hostShortcuts: { kind: "jumpList", on: true },
      quickTerminal: { keys: "", state: "off" },
    });
    const next = await system.set({
      notifications: false,
      hostShortcuts: false,
      quickTerminalKeys: "Control+Alt+T",
      startInTray: true,
    });
    expect(next.quickTerminal).toEqual({ keys: "Control+Alt+T", state: "on" });
    expect(desktopSettings.getDesktopSettings()).toMatchObject({
      systemNotifications: false,
      hostShortcuts: false,
      startInTray: true,
    });
  });

  it("keeps keys it can't use out of the settings", async () => {
    const { system, desktopSettings } = features();
    await system.set({ quickTerminalKeys: "T" });
    expect(desktopSettings.getDesktopSettings().quickTerminalKeys).toBe("");
  });

  it("turns start at login on and off", async () => {
    const { electron, system } = features();
    await system.set({ startAtLogin: true });
    expect(
      (electron.app as unknown as { setLoginItemSettings: unknown })
        .setLoginItemSettings,
    ).toHaveBeenCalledWith({ openAtLogin: true, args: [], enabled: true });
  });

  it("forgets the hosts on sign out and hides them on lock", () => {
    const { electron, system } = features();
    system.setTexts({
      lockedAlertTitle: "",
      lockedAlertBody: "",
      pinnedHosts: "Pinned",
      recentHosts: "Recent",
    });
    system.hostShortcuts.setHosts(HOSTS);
    system.onLock(true);
    system.onSignOut();
    expect(electron.app.setJumpList).toHaveBeenLastCalledWith(null);
    system.quit();
    expect(electron.globalShortcut.unregister).not.toHaveBeenCalled();
  });
});
