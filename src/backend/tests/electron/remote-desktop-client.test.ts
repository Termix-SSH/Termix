import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  mstscArgs,
  openRemoteDesktop,
} = require("../../../../electron/remote-desktop-client.cjs");

const target = { host: "server.example.com", port: 3390 };

describe("Windows Remote Desktop without a file", () => {
  it("puts only checked values on the command line", () => {
    expect(mstscArgs(target)).toEqual([
      "/v:server.example.com:3390",
      "/prompt",
    ]);
    expect(
      mstscArgs({ ...target, console: true, width: 1600, height: 900 }),
    ).toEqual([
      "/v:server.example.com:3390",
      "/prompt",
      "/admin",
      "/w:1600",
      "/h:900",
    ]);
    expect(mstscArgs({ host: "fe80::1", port: 3389 })[0]).toBe(
      "/v:[fe80::1]:3389",
    );
    expect(mstscArgs({ host: "bücher.example", port: 3389 })[0]).toBe(
      "/v:bücher.example:3389",
    );
  });

  it("refuses anything that is not an address and a port", () => {
    for (const host of [
      "",
      "/admin",
      "a b",
      "-x",
      "a/b",
      "C:\\x.rdp",
      'a"b',
      "a\nb",
      null,
      5,
    ])
      expect(() => mstscArgs({ host, port: 3389 }), String(host)).toThrow();
    for (const port of [0, 70000, "x", undefined])
      expect(() => mstscArgs({ ...target, port })).toThrow();
    expect(() => mstscArgs({ ...target, width: 5, height: 5 })).toThrow();
  });

  it("starts the system's own mstsc and reports a failure", async () => {
    const child = () => Object.assign(new EventEmitter(), { unref: vi.fn() });
    const good = child();
    const spawn = vi.fn(() => {
      queueMicrotask(() => good.emit("spawn"));
      return good;
    });
    const deps = { platform: "win32", systemRoot: "C:\\Windows", spawn };
    expect(await openRemoteDesktop(target, deps)).toEqual({ success: true });
    expect(spawn).toHaveBeenCalledWith(
      "C:\\Windows\\System32\\mstsc.exe",
      ["/v:server.example.com:3390", "/prompt"],
      { detached: true, stdio: "ignore" },
    );

    const bad = child();
    const failing = () => {
      queueMicrotask(() => bad.emit("error", new Error("missing")));
      return bad;
    };
    expect(
      await openRemoteDesktop(target, { ...deps, spawn: failing }),
    ).toEqual({ success: false, error: "missing" });
  });

  it("does nothing on other systems", async () => {
    const spawn = vi.fn();
    expect(
      await openRemoteDesktop(target, { platform: "linux", spawn }),
    ).toMatchObject({ success: false });
    expect(spawn).not.toHaveBeenCalled();
  });
});
