import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyRestore,
  cancelRestore,
  failedRestore,
  finishRestore,
  finishUndo,
  markReady,
  needsRemoteUndo,
  restoreWaits,
} from "../../server-backup/swap.js";

let dir: string;
const note = {
  createdAt: "2026-12-23T00:00:00.000Z",
  version: "27.1.0",
  file: "x.tmxbackup",
  users: 2,
  hosts: 3,
  by: "firstRun",
};

const put = (file: string, body: string) => {
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
};
const live = () =>
  Object.fromEntries(
    (fs.readdirSync(dir, { recursive: true }) as string[])
      .filter((name) => !/^(\.restore|backups)/.test(name))
      .filter((name) => fs.statSync(path.join(dir, name)).isFile())
      .sort()
      .map((name) => [name, fs.readFileSync(path.join(dir, name), "utf8")]),
  );

const OLD = {
  ".env": "old",
  "db.sqlite.pages": "old",
  "db.sqlite.pages-wal": "old log",
  "plugins/a/x": "old",
  "ssl/key": "old",
};
const NEW = { ".env": "new", "db.sqlite.pages": "new", "plugins/b/x": "new" };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-swap-"));
  for (const [file, body] of Object.entries(OLD)) put(file, body);
  for (const [file, body] of Object.entries(NEW)) {
    put(`.restore/new/${file}`, body);
  }
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ready = (options: { remote?: boolean; keepOld?: boolean } = {}) =>
  markReady(dir, {
    remote: false,
    keepOld: false,
    replaces: ["plugins", "ssl"],
    note,
    ...options,
  });
const start = () => applyRestore(dir, { countTry: true });

describe("putting a restore in place", () => {
  it("does nothing without one", () => {
    expect(start()).toBe("none");
    expect(finishRestore(dir)).toBeNull();
    expect(live()).toEqual(OLD);
  });

  it("swaps at the next start and cleans up after a good one", () => {
    ready();
    expect(restoreWaits(dir)).toBe(true);
    expect(live()).toEqual(OLD);
    // The entrypoint first, then the server.
    expect(applyRestore(dir, { countTry: false })).toBe("swapped");
    expect(live()).toEqual(NEW);
    expect(start()).toBe("trying");
    expect(finishRestore(dir)).toEqual(note);
    expect(live()).toEqual(NEW);
    expect(fs.existsSync(path.join(dir, ".restore"))).toBe(false);
  });

  it("keeps what it replaced when there was something", () => {
    ready({ keepOld: true });
    start();
    finishRestore(dir);
    const [kept] = fs.readdirSync(path.join(dir, "backups"));
    expect(kept).toMatch(/^replaced-/);
    expect(
      fs.readFileSync(path.join(dir, "backups", kept, "ssl/key"), "utf8"),
    ).toBe("old");
  });

  it("copies what it replaced when the backups folder is its own mount", () => {
    ready({ keepOld: true });
    start();
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (path.basename(String(a)) === "old") {
        throw Object.assign(new Error("other disk"), { code: "EXDEV" });
      }
      rename(a, b);
    });
    expect(finishRestore(dir)).toEqual(note);
    const [kept] = fs.readdirSync(path.join(dir, "backups"));
    expect(
      fs.readFileSync(path.join(dir, "backups", kept, "ssl/key"), "utf8"),
    ).toBe("old");
    expect(restoreWaits(dir)).toBe(false);
  });

  it("never goes back only because the old data could not be put away", () => {
    ready({ keepOld: true });
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (path.basename(String(a)) === "old") {
        throw Object.assign(new Error("no rights"), { code: "EACCES" });
      }
      rename(a, b);
    });
    for (let i = 0; i < 5; i++) {
      expect(start()).toBe(i ? "trying" : "swapped");
      expect(() => finishRestore(dir)).toThrow("no rights");
    }
    expect(live()).toEqual(NEW);
  });

  it("goes back after three starts that failed", () => {
    ready();
    for (const expected of ["swapped", "trying", "trying"]) {
      expect(start()).toBe(expected);
    }
    // The restored server left a log next to its database.
    put("db.sqlite.pages-wal", "new log");
    put("db.sqlite.pages-shm", "new");
    expect(start()).toBe("undone");
    expect(live()).toEqual(OLD);
    expect(failedRestore(dir)).toEqual(note);
    expect(start()).toBe("none");
    expect(restoreWaits(dir)).toBe(false);
  });

  it("clears a remote database before it is done going back", () => {
    ready({ remote: true });
    for (let i = 0; i < 3; i++) start();
    expect(needsRemoteUndo(dir)).toBe(false);
    expect(start()).toBe("undone");
    expect(needsRemoteUndo(dir)).toBe(true);
    // Cut off before the tables were dropped: it asks again.
    expect(start()).toBe("undone");
    expect(needsRemoteUndo(dir)).toBe(true);
    finishUndo(dir);
    expect(start()).toBe("none");
    expect(live()["ssl/key"]).toBe("old");
  });

  it("can be called off before the restart", () => {
    ready();
    cancelRestore(dir);
    expect(start()).toBe("none");
    expect(live()).toEqual(OLD);
  });

  it("survives being cut off at every single move", () => {
    const rename = fs.renameSync;
    const base = dir;
    let finished = 0;
    for (let stopAt = 1; stopAt < 40; stopAt++) {
      dir = path.join(base, `run-${stopAt}`);
      for (const [file, body] of Object.entries(OLD)) put(file, body);
      for (const [file, body] of Object.entries(NEW)) {
        put(`.restore/new/${file}`, body);
      }
      ready();
      let moves = 0;
      const cut = vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
        if (++moves === stopAt) throw new Error("power cut");
        rename(a, b);
      });
      let failed = false;
      try {
        start();
      } catch {
        failed = true;
      }
      cut.mockRestore();
      if (!failed) finished++;
      if (failed) start();
      expect(live(), `forward, cut at ${stopAt}`).toEqual(
        // An unneeded folder is left alone when it cannot be moved.
        failed ? NEW : live(),
      );

      for (let i = 0; i < 3 && start() !== "undone"; i++);
      expect(live(), `back, cut at ${stopAt}`).toEqual(OLD);
    }
    expect(finished).toBeGreaterThan(0);
    dir = base;
  });

  it("copies when a folder is a mount of its own", () => {
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if ([a, b].includes(path.join(dir, "plugins"))) {
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      }
      rename(a, b);
    });
    const remove = fs.rmSync;
    vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      if (file === path.join(dir, "plugins")) throw new Error("busy");
      remove(file, options);
    });
    ready();
    expect(start()).toBe("swapped");
    expect(live()).toEqual(NEW);
  });

  it("leaves a folder it may not touch as it is", () => {
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (String(a).endsWith("ssl")) {
        throw Object.assign(new Error("read only"), { code: "EROFS" });
      }
      rename(a, b);
    });
    ready();
    start();
    expect(live()).toEqual({ ...NEW, "ssl/key": "old" });
  });
});
