import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fakeElectron, fakeSettings, fakeState } from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  createSystemNotifications,
} = require("../../../../electron/system-notifications.cjs");

class FakeNotification extends EventEmitter {
  static made: FakeNotification[] = [];
  static isSupported = () => true;
  show = vi.fn();
  close = vi.fn();
  constructor(readonly options: Record<string, unknown>) {
    super();
    FakeNotification.made.push(this);
  }
}

const TEXTS = {
  lockedAlertTitle: "New alert",
  lockedAlertBody: "Unlock to read",
  pinnedHosts: "Pinned",
  recentHosts: "Recent",
};

function harness({
  focused = false,
  locked = false,
  saved = { systemNotifications: true } as Record<string, unknown>,
  platform = "win32",
} = {}) {
  FakeNotification.made = [];
  const electron = fakeElectron();
  const onClick = vi.fn();
  const state = fakeState({
    appLock: { isLocked: () => locked },
  });
  const notifications = createSystemNotifications({
    electron: {
      BrowserWindow: { getFocusedWindow: () => (focused ? {} : null) },
      Notification: FakeNotification,
    },
    state,
    desktopSettings: fakeSettings(saved),
    icon: "/icon.png",
    getTexts: () => TEXTS,
    onClick,
    log: vi.fn(),
    platform,
  });
  return { electron, notifications, onClick };
}

const alert = {
  origin: "local",
  title: "Disk full",
  body: "web-1 is at 98%",
  severity: "critical",
  hostId: 4,
};

describe("system notifications", () => {
  it("shows an alert while the app is in the back, and opens alerts", () => {
    const { notifications, onClick } = harness();
    expect(notifications.show(alert)).toBe(true);
    const [shown] = FakeNotification.made;
    expect(shown.options).toEqual({
      title: "Disk full",
      body: "web-1 is at 98%",
    });
    shown.emit("click");
    expect(onClick).toHaveBeenCalledWith({ action: "alerts" });
  });

  it("hands a linked server's alert to the page with its host", () => {
    const { notifications, onClick } = harness({ platform: "linux" });
    notifications.show({ ...alert, origin: "linked" });
    const [shown] = FakeNotification.made;
    expect(shown.options).toMatchObject({
      icon: "/icon.png",
      urgency: "critical",
    });
    shown.emit("click");
    expect(onClick).toHaveBeenCalledWith({
      action: "alert",
      title: "Disk full",
      body: "web-1 is at 98%",
      severity: "critical",
      hostId: 4,
    });
  });

  it("says nothing of the alert while the app is locked", () => {
    const { notifications, onClick } = harness({ locked: true, focused: true });
    notifications.show(alert);
    const [shown] = FakeNotification.made;
    expect(shown.options).toEqual({
      title: "New alert",
      body: "Unlock to read",
    });
    shown.emit("click");
    expect(onClick).toHaveBeenCalledWith({ action: "alerts" });
  });

  it("stays quiet in front, when turned off and without a title", () => {
    expect(harness({ focused: true }).notifications.show(alert)).toBe(false);
    expect(
      harness({ saved: { systemNotifications: false } }).notifications.show(
        alert,
      ),
    ).toBe(false);
    expect(harness().notifications.show({ body: "x" })).toBe(false);
    expect(FakeNotification.made).toHaveLength(0);
  });

  it("closes those of one server, and the oldest of a long run", () => {
    const { notifications } = harness();
    notifications.show(alert);
    notifications.show({ ...alert, origin: "linked" });
    const [local, linked] = FakeNotification.made;
    notifications.clear("linked");
    expect(linked.close).toHaveBeenCalled();
    expect(local.close).not.toHaveBeenCalled();
    for (let i = 0; i < 8; i++) notifications.show(alert);
    expect(local.close).toHaveBeenCalled();
    notifications.clear();
    expect(FakeNotification.made.at(-1)!.close).toHaveBeenCalled();
  });

  it("forgets one the system would not show", () => {
    const { notifications } = harness();
    notifications.show(alert);
    const [failed] = FakeNotification.made;
    failed.emit("failed", {}, "no service");
    notifications.clear();
    expect(failed.close).not.toHaveBeenCalled();
  });

  it("uses the app user model id the installers set on Windows", () => {
    const main = fs.readFileSync("electron/main.cjs", "utf8");
    const builder = JSON.parse(
      fs.readFileSync("electron-builder.json", "utf8"),
    );
    expect(main).toContain(`setAppUserModelId("${builder.appId}")`);
  });
});
