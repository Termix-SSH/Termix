/**
 * The old plugins file: a plain tar of <id>.tmxplug with <id>.tmxplug.sig,
 * read from the data folder.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pluginLogger } from "../../../logging/logger.js";
import {
  findOfflineFile,
  loadOfflinePackages,
  readOfflineFile,
} from "../../../upgrade/old-plugins/offline.js";

let dir: string;

async function makeTar(
  file: string,
  entries: Record<string, string>,
): Promise<string> {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "tar-src-"));
  for (const [name, body] of Object.entries(entries)) {
    fs.mkdirSync(path.dirname(path.join(src, name)), { recursive: true });
    fs.writeFileSync(path.join(src, name), body);
  }
  const out = path.join(dir, file);
  await tar.create({ file: out, cwd: src }, Object.keys(entries));
  fs.rmSync(src, { recursive: true, force: true });
  return out;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "offline-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("readOfflineFile", () => {
  it("pairs each package with its signature and skips the rest", async () => {
    const file = await makeTar("a.tar", {
      "notes.tmxplug": "notes",
      "notes.tmxplug.sig": "sig-notes",
      "sub/cron.tmxplug": "cron",
      "sub/cron.tmxplug.sig": "sig-cron",
      "unsigned.tmxplug": "x",
      "README.txt": "hello",
      "Bad_Name.tmxplug": "x",
      "Bad_Name.tmxplug.sig": "x",
    });
    const packages = readOfflineFile(fs.readFileSync(file));
    expect([...packages.keys()].sort()).toEqual(["cron", "notes"]);
    expect(packages.get("notes")).toEqual({
      buffer: Buffer.from("notes"),
      signature: "sig-notes",
    });
  });

  it("throws on something that is not a tar", () => {
    expect(() => readOfflineFile(Buffer.from("not a tar at all"))).toThrow();
  });
});

describe("findOfflineFile and loadOfflinePackages", () => {
  it("finds the newest termix-old-plugins tar in the data folder", async () => {
    const old = await makeTar("termix-old-plugins-26.tar", {
      "a.tmxplug": "a",
      "a.tmxplug.sig": "s",
    });
    const newer = await makeTar("termix-old-plugins.tar", {
      "b.tmxplug": "b",
      "b.tmxplug.sig": "s",
    });
    await makeTar("other.tar", { "c.tmxplug": "c", "c.tmxplug.sig": "s" });
    fs.utimesSync(old, new Date(1_000), new Date(1_000));
    expect(findOfflineFile(dir)).toBe(newer);
    expect([...loadOfflinePackages(dir)!.keys()]).toEqual(["b"]);
  });

  it("answers null with no file or no folder, and says a broken file is broken", () => {
    const warn = vi.spyOn(pluginLogger, "warn").mockImplementation(() => {});
    expect(findOfflineFile(dir)).toBeNull();
    expect(loadOfflinePackages(path.join(dir, "missing"))).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    fs.writeFileSync(path.join(dir, "termix-old-plugins.tar"), "broken");
    expect(loadOfflinePackages(dir)).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Could not read termix-old-plugins.tar"),
      expect.anything(),
    );
    warn.mockRestore();
  });

  it("ignores a folder with the file's name", () => {
    fs.mkdirSync(path.join(dir, "termix-old-plugins.tar"));
    expect(findOfflineFile(dir)).toBeNull();
  });
});
