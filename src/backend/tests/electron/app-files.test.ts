import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeElectron } from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  createLog,
  dataDirProblem,
  setupDataDir,
} = require("../../../../electron/app-log.cjs");
const {
  clearCacheAfterUpdate,
} = require("../../../../electron/client-cache.cjs");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the data folder", () => {
  it("is the user's profile unless told otherwise", () => {
    vi.stubEnv("TERMIX_DATA_DIR", "");
    const { app, userData } = fakeElectron();
    setupDataDir(app, path.join(userData, "termix"));
    expect(app.setPath).not.toHaveBeenCalled();
  });

  it("is next to a portable app, or the one TERMIX_DATA_DIR names", () => {
    vi.stubEnv("TERMIX_DATA_DIR", "");
    const { app, userData } = fakeElectron();
    fs.writeFileSync(path.join(userData, ".portable"), "");
    const exe = path.join(userData, "termix");
    setupDataDir(app, exe);
    const portable = path.join(userData, "data");
    expect(app.setPath).toHaveBeenLastCalledWith("userData", portable);
    expect(dataDirProblem(portable)).toBeNull();
    expect(fs.readdirSync(portable)).toEqual([]);

    vi.stubEnv("TERMIX_DATA_DIR", path.join(userData, "own"));
    setupDataDir(app, exe);
    expect(app.setPath).toHaveBeenLastCalledWith(
      "userData",
      path.join(userData, "own"),
    );
  });

  it("says so when the folder can't be written, but not on a full disk", () => {
    const { userData } = fakeElectron();
    const file = path.join(userData, "file");
    fs.writeFileSync(file, "");
    expect(dataDirProblem(path.join(file, "data"))).toContain(file);
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
      throw Object.assign(new Error("no space"), { code: "ENOSPC" });
    });
    expect(dataDirProblem(userData)).toBeNull();
  });
});

describe("the app's log", () => {
  it("writes to the file and the console, and survives a full disk", () => {
    const { userData } = fakeElectron();
    const file = path.join(userData, "termix-main.log");
    vi.spyOn(console, "log").mockImplementation(() => {});
    createLog(file)("Started", { port: 1 });
    expect(fs.readFileSync(file, "utf8")).toMatch(
      /^\[\d{4}-.*Z\] Started \{"port":1\}\n$/,
    );
    expect(() => createLog(path.join(userData, "no/dir"))("x")).not.toThrow();
    createLog(file)("Failed:", new Error("disk full"));
    expect(fs.readFileSync(file, "utf8")).toContain("Error: disk full");
    expect(console.log).toHaveBeenCalledTimes(3);
  });

  it("starts a new file once the old one got big", () => {
    const { userData } = fakeElectron();
    const file = path.join(userData, "termix-main.log");
    vi.spyOn(console, "log").mockImplementation(() => {});
    fs.writeFileSync(file, "x".repeat(6 * 1024 * 1024));
    createLog(file)("Started");
    expect(fs.statSync(file).size).toBeLessThan(100);
    expect(fs.statSync(`${file}.old`).size).toBe(6 * 1024 * 1024);
  });
});

describe("Chromium's cache after an update", () => {
  function harness() {
    const { app, session, userData } = fakeElectron();
    const file = path.join(userData, "client-cache-build.json");
    const log = vi.fn();
    const clear = (current: number) =>
      clearCacheAfterUpdate({
        app,
        session: session.defaultSession,
        file,
        log,
        current,
      });
    return { session: session.defaultSession, file, log, clear };
  }

  it("is cleared once for every new build", async () => {
    const { session, clear } = harness();
    await clear(5);
    expect(session.clearCache).toHaveBeenCalledOnce();
    expect(session.clearCodeCaches).toHaveBeenCalledOnce();
    const [{ storages }] = session.clearStorageData.mock
      .calls[0] as unknown as [{ storages: string[] }];
    // The page's own settings stay.
    expect(storages).not.toContain("localstorage");
    await clear(5);
    expect(session.clearCache).toHaveBeenCalledOnce();
    await clear(6);
    expect(session.clearCache).toHaveBeenCalledTimes(2);
  });

  it("clears the rest when one part fails, and again after a broken file", async () => {
    const { session, clear, file, log } = harness();
    session.clearCache.mockRejectedValue(new Error("busy"));
    fs.writeFileSync(file, "not json");
    await clear(5);
    expect(session.clearStorageData).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(
      "Failed to clear Electron HTTP cache:",
      "busy",
    );
    expect(JSON.parse(fs.readFileSync(file, "utf8")).buildTimestamp).toBe(5);
  });
});
