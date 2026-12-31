import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  localTree,
  swapCase,
  TooManyFilesError,
  walkTree,
  type FoundEntry,
} from "../../../features/file-manager/sync-tree.js";
import type { SyncEntry } from "../../../../types/folder-sync.js";

const file = (name: string): FoundEntry => ({
  name,
  type: "file",
  size: 1,
  modified: 1,
});
const folder = (name: string): FoundEntry => ({
  ...file(name),
  type: "folder",
});

async function walk(
  folders: Record<string, FoundEntry[] | Error>,
  change: Partial<Parameters<typeof walkTree>[0]> = {},
  signal = new AbortController().signal,
) {
  const entries: SyncEntry[] = [];
  const asked: string[] = [];
  const side = await walkTree(
    {
      root: "/srv",
      windows: false,
      isSame: async () => false,
      list: async (name) => {
        asked.push(name);
        const found = folders[name] ?? [];
        if (found instanceof Error) throw found;
        return found;
      },
      ...change,
    },
    ["skip/"],
    signal,
    (more) => void entries.push(...more),
  );
  return { ...side, entries, asked };
}

describe("walkTree", () => {
  it("walks everything but ignored folders and links", async () => {
    const found = await walk({
      "": [
        file("a"),
        folder("d"),
        folder("skip"),
        { ...file("l"), type: "link" },
      ],
      d: [folder("e")],
      "d/e": [file("b")],
    });
    expect(found.asked).toEqual(["", "d", "d/e"]);
    expect(found.entries.map((entry) => entry.path)).toEqual([
      "a",
      "d",
      "skip",
      "l",
      "d/e",
      "d/e/b",
    ]);
  });

  it("drops names no file system has", async () => {
    const names = ["", ".", "..", "../../etc", "a/b", "a\0b", "ok"];
    const found = await walk({ "": names.map(file) });
    expect(found.entries.map((entry) => entry.path)).toEqual(["ok"]);
  });

  it("marks a folder it can't read, and fails when that is the root", async () => {
    const found = await walk({
      "": [folder("d"), file("a")],
      d: new Error("denied"),
    });
    expect(found.entries.at(-1)).toMatchObject({ path: "d", unread: true });
    await expect(walk({ "": new Error("gone") })).rejects.toThrow("gone");
  });

  it("stops at too many files, and when asked", async () => {
    const lots = Array.from({ length: 200_001 }, (_, i) => file(`f${i}`));
    await expect(walk({ "": lots })).rejects.toBeInstanceOf(TooManyFilesError);
    const controller = new AbortController();
    controller.abort();
    await expect(
      walk({ "": [folder("d")] }, {}, controller.signal),
    ).rejects.toThrow();
  });

  it("finds out whether case matters", async () => {
    const asked: string[][] = [];
    const isSame = async (...pair: string[]) => {
      asked.push(pair);
      return true;
    };
    expect((await walk({}, { isSame })).ignoreCase).toBe(true);
    expect(asked).toEqual([["/srv", "/SRV"]]);
    asked.length = 0;
    const digits = { root: "/1", isSame };
    await walk({ "": [file("2"), file("b")] }, digits);
    expect(asked).toEqual([["/1/b", "/1/B"]]);
    expect((await walk({}, digits)).ignoreCase).toBe(false);
    expect(
      (await walk({}, { isSame: () => Promise.reject(new Error("x")) }))
        .ignoreCase,
    ).toBe(false);
    expect((await walk({}, { windows: true })).ignoreCase).toBe(true);
  });
});

it("swapCase", () => {
  expect(swapCase("/Srv/a1")).toBe("/sRV/A1");
});

describe("localTree", () => {
  let root = "";
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "sync-tree-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("reads sizes and times", async () => {
    fs.writeFileSync(path.join(root, "a"), "abc");
    fs.utimesSync(path.join(root, "a"), 5, 5);
    const found = await localTree(root, [], new AbortController().signal);
    expect(found.entries).toEqual([
      { path: "a", type: "file", size: 3, modified: 5000 },
    ]);
    expect(found.windows).toBe(process.platform === "win32");
  });
});
