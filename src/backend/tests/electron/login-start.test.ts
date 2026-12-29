import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  createLoginStart,
  quoteExec,
} = require("../../../../electron/login-start.cjs");

const tempHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "termix-login-"));

function fakeApp(item: Record<string, unknown> = {}) {
  return {
    isPackaged: true,
    getLoginItemSettings: vi.fn(() => item),
    setLoginItemSettings: vi.fn(),
  };
}

function make(options: Record<string, unknown> = {}) {
  return createLoginStart({
    app: fakeApp(),
    log: vi.fn(),
    env: {},
    execPath: "/opt/Termix/termix",
    ...options,
  });
}

describe("start at login on Linux", () => {
  it("writes and removes an autostart entry", async () => {
    const home = tempHome();
    const login = make({ platform: "linux", home });
    const file = path.join(home, ".config/autostart/termix.desktop");
    expect(login.read(false)).toEqual({ on: false, blocked: null });

    await login.write(true, true);
    expect(fs.readFileSync(file, "utf8")).toContain(
      "Exec=/opt/Termix/termix --hidden",
    );
    expect(login.read(true)).toEqual({ on: true, blocked: null });

    await login.write(false, true);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("starts the AppImage itself and sees an entry the desktop turned off", async () => {
    const home = tempHome();
    const login = make({
      platform: "linux",
      home,
      env: { APPIMAGE: "/home/a b/Termix.AppImage" },
    });
    await login.write(true, false);
    const file = path.join(home, ".config/autostart/termix.desktop");
    const entry = fs.readFileSync(file, "utf8");
    expect(entry).toContain('Exec="/home/a b/Termix.AppImage"\n');
    fs.writeFileSync(file, `${entry}Hidden=true\n`);
    expect(login.read(false)).toEqual({ on: false, blocked: "system" });
  });

  it("asks the portal in a Flatpak and reads what it wrote", async () => {
    const home = tempHome();
    const file = path.join(home, ".config/autostart/com.karmaa.termix.desktop");
    const run = vi.fn(async (_file: string, args: string[]) => {
      const options = args.at(-1)!;
      if (options.includes("<true>")) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "[Desktop Entry]\nExec=run.sh --hidden\n");
      } else fs.rmSync(file, { force: true });
    });
    const login = make({
      platform: "linux",
      home,
      env: { FLATPAK_ID: "com.karmaa.termix", XDG_CONFIG_HOME: "/sandbox" },
      run,
    });
    await login.write(true, true);
    expect(run.mock.calls[0][0]).toBe("gdbus");
    expect(run.mock.calls[0][1].at(-1)).toBe(
      "{'autostart': <true>, 'commandline': <['run.sh', '--hidden']>}",
    );
    expect(login.read(true)).toEqual({ on: true, blocked: null });
    await login.write(false, false);
    expect(login.read(false)).toEqual({ on: false, blocked: null });
  });

  it("gives up when the portal writes nothing", async () => {
    const log = vi.fn();
    const login = make({
      platform: "linux",
      home: tempHome(),
      env: { FLATPAK_ID: "com.karmaa.termix" },
      run: async () => {},
      portalWaitMs: 1,
      log,
    });
    await login.write(true, false);
    expect(log).toHaveBeenCalled();
    expect(login.read(false).on).toBe(false);
  });
});

describe("start at login on Windows and macOS", () => {
  it("sets the login item with the tray argument on Windows", async () => {
    const app = fakeApp({
      openAtLogin: true,
      executableWillLaunchAtLogin: true,
    });
    const login = make({ platform: "win32", app });
    await login.write(true, true);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true,
      args: ["--hidden"],
      enabled: true,
    });
    expect(login.read(true)).toEqual({ on: true, blocked: null });
    expect(app.getLoginItemSettings).toHaveBeenCalledWith({
      args: ["--hidden"],
    });
  });

  it("shows what Task Manager or System Settings did", () => {
    const off = fakeApp({
      openAtLogin: true,
      executableWillLaunchAtLogin: false,
    });
    expect(make({ platform: "win32", app: off }).read(false)).toEqual({
      on: false,
      blocked: "system",
    });
    const waiting = fakeApp({ status: "requires-approval" });
    expect(make({ platform: "darwin", app: waiting }).read(false)).toEqual({
      on: false,
      blocked: "approval",
    });
  });

  it("starts hidden only when the login asked for it", () => {
    const argv = ["termix", "--hidden"];
    expect(make({ platform: "win32" }).startsHidden(false, argv)).toBe(true);
    expect(make({ platform: "linux" }).startsHidden(true, ["termix"])).toBe(
      false,
    );
    const app = fakeApp({ wasOpenedAtLogin: true });
    const mac = make({ platform: "darwin", app });
    expect(mac.startsHidden(true, ["Termix"])).toBe(true);
    expect(mac.startsHidden(false, ["Termix"])).toBe(false);
  });

  it("quotes what a desktop entry would split", () => {
    expect(quoteExec("/opt/Termix/termix")).toBe("/opt/Termix/termix");
    expect(quoteExec("/a dir/$x")).toBe('"/a dir/\\\\$x"');
    expect(quoteExec("/100%u/termix")).toBe("/100%%u/termix");
  });
});
