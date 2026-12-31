import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  askToStartOver,
  startOverIfAsked,
} = require("../../../../electron/start-over.cjs");

let dir: string;
const at = new Date("2027-01-02T03:04:05Z");
const aside = () => path.join(dir, "set-aside-2027-01-02-03-04-05");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-start-over-"));
  for (const name of ["app-lock.json", "settings.json", "SingletonLock"])
    fs.writeFileSync(path.join(dir, name), name);
  fs.mkdirSync(path.join(dir, "server-data"));
  fs.writeFileSync(path.join(dir, "server-data/db"), "hosts");
  fs.mkdirSync(path.join(dir, "set-aside-older"));
});

describe("starting over", () => {
  it("does nothing until it is asked for, and then only once", () => {
    expect(startOverIfAsked(dir, vi.fn(), at)).toBe(false);
    askToStartOver(dir);
    expect(startOverIfAsked(dir, vi.fn(), at)).toBe(true);
    expect(startOverIfAsked(dir, vi.fn(), at)).toBe(false);
  });

  it("moves the data away together with its lock", () => {
    askToStartOver(dir);
    startOverIfAsked(dir, vi.fn(), at);
    expect(fs.readdirSync(dir).sort()).toEqual([
      "SingletonLock",
      "set-aside-2027-01-02-03-04-05",
      "set-aside-older",
    ]);
    expect(fs.readdirSync(aside()).sort()).toEqual([
      "app-lock.json",
      "server-data",
      "settings.json",
    ]);
    expect(fs.readFileSync(path.join(aside(), "server-data/db"), "utf8")).toBe(
      "hosts",
    );
  });

  it("puts everything back when one thing can't be moved", () => {
    askToStartOver(dir);
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from) === path.join(dir, "app-lock.json"))
        throw new Error("in use");
      rename(from, to);
    });
    expect(startOverIfAsked(dir, vi.fn(), at)).toBe(false);
    spy.mockRestore();
    expect(fs.existsSync(path.join(dir, "app-lock.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "server-data/db"))).toBe(true);
    expect(fs.readdirSync(aside())).toEqual([]);
  });
});
