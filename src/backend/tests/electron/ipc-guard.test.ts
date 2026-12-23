import fs from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { electronSources, fakeElectron } from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  createIpcGuard,
  validators: v,
} = require("../../../../electron/ipc-guard.cjs");
const { IPC_ARGS } = require("../../../../electron/ipc-args.cjs");
const {
  registerIpcHandlers,
} = require("../../../../electron/ipc-handlers.cjs");

function setup() {
  const mainFrame = { url: "app://termix/index.html" };
  const webContents = { mainFrame };
  const main = { webContents, isDestroyed: () => false };
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const ipcMain = {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
      handlers.set(channel, fn),
    on: (channel: string, fn: (...args: unknown[]) => unknown) =>
      handlers.set(channel, fn),
  };
  const guard = createIpcGuard({
    ipcMain,
    getMainWindow: () => main,
    isAppUrl: (url: string) => url.startsWith("app://termix/"),
    args: IPC_ARGS,
  });
  const fromApp = { sender: webContents, senderFrame: mainFrame };
  return { guard, handlers, webContents, mainFrame, fromApp };
}

describe("IPC guard", () => {
  it("lets the app page call and passes the checked arguments", async () => {
    const { guard, handlers, fromApp } = setup();
    const fn = vi.fn((_e: unknown, key: string) => key);
    guard.handle("get-setting", fn);
    expect(handlers.get("get-setting")!(fromApp, "theme")).toBe("theme");
  });

  it("refuses a frame inside the page", () => {
    const { guard, handlers, webContents } = setup();
    guard.handle("get-app-version", () => "1");
    const sub = { sender: webContents, senderFrame: { url: "app://termix/x" } };
    expect(() => handlers.get("get-app-version")!(sub)).toThrow(/Not allowed/);
  });

  it("refuses another window", () => {
    const { guard, handlers, mainFrame } = setup();
    guard.handle("get-app-version", () => "1");
    const other = { sender: {}, senderFrame: mainFrame };
    expect(() => handlers.get("get-app-version")!(other)).toThrow(
      /Not allowed/,
    );
  });

  it("lets a moved tab's window call, only its top frame on the app", () => {
    const mainFrame = { url: "app://termix/index.html" };
    const popoutFrame = { url: "app://termix/index.html?view=terminal" };
    const popout = { webContents: { mainFrame: popoutFrame } };
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const guard = createIpcGuard({
      ipcMain: {
        handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
          handlers.set(channel, fn),
        on: () => {},
      },
      getMainWindow: () => ({ webContents: { mainFrame } }),
      getPopouts: () => [popout],
      isAppUrl: (url: string) => url.startsWith("app://termix/"),
      args: IPC_ARGS,
    });
    guard.handle("get-app-version", () => "1");
    const call = handlers.get("get-app-version")!;
    const sender = popout.webContents;
    expect(call({ sender, senderFrame: popoutFrame })).toBe("1");
    expect(() =>
      call({ sender, senderFrame: { url: popoutFrame.url } }),
    ).toThrow(/Not allowed/);
    popoutFrame.url = "https://evil.example/";
    expect(() => call({ sender, senderFrame: popoutFrame })).toThrow(
      /Not allowed/,
    );
  });

  it("refuses the main frame once it shows a foreign page", () => {
    const { guard, handlers, fromApp, mainFrame } = setup();
    guard.handle("get-app-version", () => "1");
    mainFrame.url = "https://evil.example/";
    expect(() => handlers.get("get-app-version")!(fromApp)).toThrow(
      /Not allowed/,
    );
  });

  it("refuses a destroyed frame", () => {
    const { guard, handlers, webContents } = setup();
    guard.handle("get-app-version", () => "1");
    expect(() =>
      handlers.get("get-app-version")!({
        sender: webContents,
        senderFrame: null,
      }),
    ).toThrow();
  });

  it("drops one way messages it refuses", () => {
    const { guard, handlers, webContents } = setup();
    const fn = vi.fn();
    guard.on("set-tray-notice-text", fn);
    handlers.get("set-tray-notice-text")!(
      { sender: webContents, senderFrame: { url: "https://evil.example" } },
      { title: "a", body: "b" },
    );
    expect(fn).not.toHaveBeenCalled();
  });

  it("will not register a handler with arguments and no check", () => {
    const { guard } = setup();
    expect(() =>
      guard.handle("unchecked-channel", (_e: unknown, x: unknown) => x),
    ).toThrow(/no argument check/);
  });
});

describe("IPC argument checks", () => {
  it.each([
    "__proto__",
    "constructor",
    "prototype",
    "",
    "a b",
    "x".repeat(129),
  ])("refuses setting key %j", (key) => {
    expect(() => IPC_ARGS["set-setting"](key, 1)).toThrow();
  });

  it("refuses a huge setting value", () => {
    expect(() => IPC_ARGS["set-setting"]("k", "x".repeat(70 * 1024))).toThrow();
  });

  it("keeps only known dialog fields", () => {
    const [options] = IPC_ARGS["show-open-dialog"]({
      title: "Pick",
      properties: ["openFile", "evilFlag"],
      securityScopedBookmarks: true,
      filters: [{ name: "Exe", extensions: ["exe"] }],
    });
    expect(options).toEqual({
      title: "Pick",
      properties: ["openFile"],
      filters: [{ name: "Exe", extensions: ["exe"] }],
    });
  });

  it("refuses bad filter extensions", () => {
    expect(() =>
      IPC_ARGS["show-save-dialog"]({
        filters: [{ name: "x", extensions: ["a/b"] }],
      }),
    ).toThrow();
  });

  it("checks temp ids and encodings", () => {
    expect(IPC_ARGS["cleanup-temp-file"]("123-abc")).toEqual(["123-abc"]);
    expect(() => IPC_ARGS["cleanup-temp-file"]("../../x")).toThrow();
    expect(IPC_ARGS["copy-temp-files"]("123-abc")).toEqual(["123-abc"]);
    expect(() => IPC_ARGS["copy-temp-files"]("../../x")).toThrow();
    expect(() =>
      IPC_ARGS["create-temp-file"]({
        fileName: "a",
        content: "",
        encoding: "hex",
      }),
    ).toThrow();
    expect(() => IPC_ARGS["start-drag-files"](["1-a", "../x"])).toThrow();
  });

  it("checks title bar colors", () => {
    expect(IPC_ARGS["set-title-bar-overlay"]({ color: "#0f0f14" })).toEqual([
      { color: "#0f0f14" },
    ]);
    expect(() =>
      IPC_ARGS["set-title-bar-overlay"]({ color: "url(javascript:1)" }),
    ).toThrow();
  });

  it("checks the update mode and the tray text", () => {
    expect(() => IPC_ARGS["desktop-update-set-mode"]("sometimes")).toThrow();
    expect(() =>
      IPC_ARGS["set-tray-notice-text"]({ title: 1, body: "" }),
    ).toThrow();
  });

  it("checks embedded view ids and bounds", () => {
    expect(
      IPC_ARGS["embedded-view-bounds"]("v1", { x: -5, y: "2", width: 1e9 }),
    ).toEqual(["v1", { x: 0, y: 2, width: 100000, height: 0 }]);
    expect(() => IPC_ARGS["embedded-view-close"]("a/b")).toThrow();
    const navigate = IPC_ARGS["embedded-view-navigate"];
    expect(navigate("v1", "reload")).toEqual(["v1", "reload"]);
    expect(navigate("v1", "https://evil.example/")).toEqual(["v1", "back"]);
    const signIn = IPC_ARGS["embedded-view-sign-in"];
    expect(signIn("v1", "root", "")).toEqual(["v1", "root", ""]);
    expect(() => signIn("v1", "root", { a: 1 })).toThrow();
    expect(() => signIn("v1", "x".repeat(600), "")).toThrow();
    // Certificate trust never comes from the renderer.
    expect(
      v.viewOpen({ id: "a", url: "https://x", ignoreCert: true }),
    ).not.toHaveProperty("ignoreCert");
    const grant = "a".repeat(48);
    expect(
      v.viewOpen({
        id: "a",
        grant,
        pluginId: "web-endpoint",
        url: "https://evil.example/",
      }),
    ).toEqual({
      id: "a",
      grant,
      pluginId: "web-endpoint",
      bounds: {},
      visible: true,
    });
    expect(() =>
      v.viewOpen({ id: "a", grant: "short", pluginId: "x" }),
    ).toThrow();
    expect(() => v.viewOpen({ id: "a", grant })).toThrow();
  });
});

describe("the desktop app's IPC", () => {
  const sources = electronSources();

  function registered() {
    const channels = new Map<string, number>();
    const add = (channel: string, handler: { length: number }) =>
      channels.set(channel, handler.length);
    registerIpcHandlers({
      electron: fakeElectron(),
      ipc: { handle: add, on: add },
    });
    return channels;
  }

  it("registers no IPC handler outside the guard", () => {
    expect(sources.match(/ipcMain\.(handle|on|once|handleOnce)\(/g)).toEqual([
      // The guard's own two.
      "ipcMain.handle(",
      "ipcMain.on(",
    ]);
  });

  it("has an argument check for every channel whose handler takes arguments", () => {
    const channels = registered();
    expect(channels.size).toBeGreaterThan(20);
    for (const [channel, params] of channels) {
      if (params > 1) expect(IPC_ARGS[channel], channel).toBeTypeOf("function");
    }
  });

  it("answers every channel the preload script uses", () => {
    const preload = fs.readFileSync("electron/preload.js", "utf8");
    const channels = registered();
    const used = [
      ...preload.matchAll(/ipcRenderer\.(?:invoke|send)\(\s*"([^"]+)"/g),
    ].map(([, channel]) => channel);
    expect(used.length).toBeGreaterThan(20);
    for (const channel of used) expect([...channels.keys()]).toContain(channel);
  });

  it("never loads a page from file://", () => {
    expect(sources).not.toMatch(/\.loadFile\(/);
    expect(sources).not.toContain("storage-blank.html");
  });
});

describe("local shell arguments", () => {
  it("takes text only, and only an added shell's id", () => {
    expect(IPC_ARGS["local-shells-add"]({ name: "a", path: "/x" })).toEqual([
      { name: "a", args: "", cwd: "" },
    ]);
    expect(() => IPC_ARGS["local-shells-add"]({ args: ["-c"] })).toThrow();
    expect(IPC_ARGS["local-shells-remove"]("user:ab-1")).toEqual(["user:ab-1"]);
    expect(() => IPC_ARGS["local-shells-remove"]("default")).toThrow();
  });
});
