import { createRequire } from "node:module";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  FakeTray,
  FakeWindow,
  fakeElectron,
  fakeSettings,
  fakeState,
} from "./fake-electron";

const root = path.resolve(import.meta.dirname, "../../../..");
const require = createRequire(import.meta.url);
const { createAppTray } = require(path.join(root, "electron/app-tray.cjs"));
const { createAppMenu } = require(path.join(root, "electron/app-menu.cjs"));

type MenuItem = {
  label?: string;
  checked?: boolean;
  role?: string;
  submenu?: MenuItem[];
  click?: () => void;
};

function harness(platform = "darwin", saved = "monochrome") {
  const electron = fakeElectron();
  const window = new FakeWindow();
  const state = fakeState({ mainWindow: window });
  const settings = fakeSettings({ macTrayIcon: saved });
  const createWindow = vi.fn();
  const log = vi.fn();
  const tray = createAppTray({
    electron,
    state,
    appRoot: root,
    desktopSettings: settings,
    log,
    platform,
  });
  const createMenu = createAppMenu({
    electron,
    state,
    desktopSettings: settings,
    setMacIcon: tray.setMacIcon,
    createWindow,
    platform,
  });
  const menu = () =>
    electron.Menu.setApplicationMenu.mock.calls.at(-1)![0] as MenuItem[];
  const iconStyles = () =>
    menu()[0].submenu!.find((item) => item.label === "Menu Bar Icon")!.submenu!;
  return {
    electron,
    window,
    state,
    settings,
    tray,
    createMenu,
    createWindow,
    log,
    menu,
    iconStyles,
  };
}

describe("macOS menu bar icon", () => {
  it("defaults to a transparent template, with an explicit color option", () => {
    const h = harness();
    h.tray.create();
    h.createMenu();
    const { images } = h.electron;
    expect(images[0].path).toMatch(/trayTemplate\.png$/);
    expect(images[0].setTemplateImage).toHaveBeenCalledWith(true);
    expect(h.iconStyles()[0].checked).toBe(true);
    h.iconStyles()[1].click!();
    expect(FakeTray.made[0].destroy).toHaveBeenCalledOnce();
    expect(h.settings.getDesktopSettings().macTrayIcon).toBe("color");
    expect(images.at(-1)!.path).toMatch(/16x16\.png$/);
    expect(images.at(-1)!.setTemplateImage).toHaveBeenCalledWith(false);
  });

  it("hides immediately, persists the choice, and keeps the app menu available to restore it", () => {
    const h = harness();
    h.tray.create();
    h.createMenu();
    h.iconStyles()[2].click!();
    expect(FakeTray.made[0].destroy).toHaveBeenCalledOnce();
    expect(FakeTray.made).toHaveLength(1);
    expect(h.settings.getDesktopSettings().macTrayIcon).toBe("hidden");
    expect(h.window.show).toHaveBeenCalledOnce();
    expect(h.iconStyles()[2].checked).toBe(true);
    h.iconStyles()[0].click!();
    expect(FakeTray.made).toHaveLength(2);
    expect(h.electron.images.at(-1)!.setTemplateImage).toHaveBeenCalledWith(
      true,
    );
  });

  it("honors hidden on launch and keeps a way to quit and to get the window back", () => {
    const h = harness("darwin", "hidden");
    h.tray.create();
    h.createMenu();
    expect(FakeTray.made).toHaveLength(0);
    expect(h.menu()[0].submenu!.some((item) => item.role === "quit")).toBe(
      true,
    );
    const back = h
      .menu()
      .find((entry) => entry.label === "Window")!
      .submenu!.find((item) => item.label === "Termix")!;
    back.click!();
    expect(h.window.show).toHaveBeenCalledOnce();
    h.state.mainWindow = null;
    back.click!();
    expect(h.createWindow).toHaveBeenCalledOnce();
  });

  it("shows a minimized window on a click, and hides a shown one", () => {
    const h = harness("win32");
    h.tray.create();
    h.window.minimized = true;
    FakeTray.made[0].emit("click");
    expect(h.window.restore).toHaveBeenCalledOnce();
    expect(h.window.hide).not.toHaveBeenCalled();
    FakeTray.made[0].emit("click");
    expect(h.window.hide).toHaveBeenCalledOnce();
  });

  it.each(["win32", "linux"])(
    "does not hide the tray or add macOS options on %s",
    (platform) => {
      const h = harness(platform, "hidden");
      h.tray.create();
      h.createMenu();
      expect(FakeTray.made).toHaveLength(1);
      const items = h.menu().flatMap((entry) => entry.submenu ?? []);
      expect(items.some((item) => item.label === "Menu Bar Icon")).toBe(false);
      expect(items.some((item) => item.role === "close")).toBe(false);
    },
  );

  it.each([1, 2])(
    "ships a transparent, black template at %sx",
    async (scale) => {
      const file = path.join(
        root,
        `public/icons/trayTemplate${scale === 2 ? "@2x" : ""}.png`,
      );
      const { data, info } = await sharp(file)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([info.width, info.height]).toEqual([16 * scale, 16 * scale]);
      const alpha = [];
      for (let i = 0; i < data.length; i += 4) {
        expect([data[i], data[i + 1], data[i + 2]]).toEqual([0, 0, 0]);
        alpha.push(data[i + 3]);
      }
      expect(alpha).toContain(0);
      expect(alpha.some((value) => value > 0)).toBe(true);
      expect(alpha.filter((value) => value > 0).length).toBeLessThan(
        alpha.length * 0.8,
      );
    },
  );
});

describe("the tray", () => {
  it("shows and hides the window, and quits past the connection guard", () => {
    const h = harness("win32");
    h.tray.create();
    const [tray] = FakeTray.made;
    expect(tray.icon).toMatch(/icon\.ico$/);
    tray.emit("click");
    expect(h.window.hide).toHaveBeenCalledOnce();
    tray.emit("click");
    expect(h.window.show).toHaveBeenCalledOnce();
    tray.menu.find((item) => item.label === "Show Window")!.click();
    expect(h.window.show).toHaveBeenCalledTimes(2);
    tray.menu.find((item) => item.label === "Quit")!.click();
    expect(h.settings.getDesktopSettings().windowPlace).toEqual({
      ...h.window.getNormalBounds(),
      maximized: false,
      fullScreen: false,
    });
    expect(h.state.isQuitting).toBe(true);
    expect(h.electron.app.quit).toHaveBeenCalledOnce();
  });

  it("goes on without a tray when the icon or the tray fails", () => {
    const h = harness("linux");
    h.electron.nativeImage.createFromPath.mockImplementation((file) => ({
      path: file,
      isEmpty: () => true,
      setTemplateImage: vi.fn(),
    }));
    h.tray.create();
    expect(h.state.tray).toBeNull();
    h.electron.nativeImage.createFromPath.mockImplementation(() => {
      throw new Error("no display");
    });
    expect(() => h.tray.create()).not.toThrow();
    expect(h.log).toHaveBeenLastCalledWith(
      "Failed to create system tray:",
      "no display",
    );
  });

  it("explains the tray once, in the page's language", () => {
    const h = harness("win32");
    h.tray.create();
    const [tray] = FakeTray.made;
    h.tray.showNoticeOnce();
    expect(tray.displayBalloon).not.toHaveBeenCalled();
    h.tray.setNoticeText({ title: "Läuft weiter", body: "Im Tray" });
    h.tray.showNoticeOnce();
    expect(tray.displayBalloon).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Läuft weiter" }),
    );
    tray.emit("balloon-show");
    h.tray.showNoticeOnce();
    expect(tray.displayBalloon).toHaveBeenCalledOnce();
  });
});
