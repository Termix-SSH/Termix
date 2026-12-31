/** A failed write reaches its caller and never leaves a cut file behind. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishFile } from "../../../utils/sync-to-disk.js";

let dir: string;
let target: string;
let fresh: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-snapshot-"));
  target = path.join(dir, "db.sqlite");
  fresh = path.join(dir, "db.sqlite.new");
  fs.writeFileSync(target, "old contents");
  fs.writeFileSync(fresh, "new contents");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("GHSA-vx6q-m29r-w78v file write errors", () => {
  it("puts the whole file in place", () => {
    publishFile(fresh, target);
    expect(fs.readFileSync(target, "utf8")).toBe("new contents");
    expect(fs.readdirSync(dir)).toEqual(["db.sqlite"]);
  });

  it("keeps the old file whole when the rename fails", () => {
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("rename failed");
    });
    expect(() => publishFile(fresh, target)).toThrow("rename failed");
    expect(fs.readFileSync(target, "utf8")).toBe("old contents");
  });

  it("fsyncs the new file before renaming it into place", () => {
    const order: string[] = [];
    const sync = fs.fsyncSync;
    const rename = fs.renameSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation((handle) => {
      order.push("sync");
      sync(handle);
    });
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      order.push("rename");
      rename(from, to);
    });
    publishFile(fresh, target);
    expect(order.slice(0, 2)).toEqual(["sync", "rename"]);
    expect(fs.readFileSync(target, "utf8")).toBe("new contents");
  });

  it("keeps the old file when fsync fails", () => {
    const rename = vi.spyOn(fs, "renameSync");
    vi.spyOn(fs, "fsyncSync").mockImplementationOnce(() => {
      throw new Error("fsync failed");
    });
    expect(() => publishFile(fresh, target)).toThrow("fsync failed");
    expect(rename).not.toHaveBeenCalled();
    expect(fs.readFileSync(target, "utf8")).toBe("old contents");
  });
});
