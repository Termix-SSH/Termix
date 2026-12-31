import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createLocalShells, splitArgs } = createRequire(import.meta.url)(
  "../../../../electron/local-shells.cjs",
);

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "shells-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function harness({ program = "/opt/nu/bin/nu", response = 0 } = {}) {
  const dialog = {
    showOpenDialog: vi.fn(async () => ({
      canceled: !program,
      filePaths: program ? [program] : [],
    })),
    showMessageBox: vi.fn(async () => ({ response })),
  };
  const shells = createLocalShells({ dialog, dir, platform: "linux" });
  const saved = () =>
    JSON.parse(fs.readFileSync(path.join(dir, "local-shells.json"), "utf8"));
  return { dialog, shells, saved };
}

const window = {};

describe("splitArgs", () => {
  it("keeps quoted words together", () => {
    expect(splitArgs(`-l  --rc="my file" 'a b' "" c:\\x`)).toEqual([
      "-l",
      "--rc=my file",
      "a b",
      "",
      "c:\\x",
    ]);
    expect(splitArgs("   ")).toEqual([]);
  });
});

describe("added shells", () => {
  it("adds the picked program after showing what will run", async () => {
    const { dialog, shells, saved } = harness();
    const added = await shells.add(window, {
      name: "",
      args: "--login",
      cwd: dir,
    });
    expect(added.id).toMatch(/^user:/);
    const [, box] = dialog.showMessageBox.mock.calls[0] as unknown as [
      unknown,
      { detail: string; defaultId: number },
    ];
    expect(box.detail).toContain("Program: /opt/nu/bin/nu");
    expect(box.detail).toContain('Arguments: "--login"');
    expect(box.detail).toContain(`Start folder: ${dir}`);
    // Enter must not add it.
    expect(box.defaultId).toBe(1);
    expect(saved()).toEqual([
      {
        id: added.id,
        name: "nu",
        path: "/opt/nu/bin/nu",
        args: ["--login"],
        cwd: dir,
      },
    ]);
  });

  it("adds nothing when a dialog is cancelled", async () => {
    for (const choice of [{ program: "" }, { response: 1 }]) {
      const { shells } = harness(choice);
      expect(
        await shells.add(window, { name: "x", args: "", cwd: "" }),
      ).toEqual({ reason: "cancelled" });
    }
    expect(fs.existsSync(path.join(dir, "local-shells.json"))).toBe(false);
  });

  it("refuses a start folder that is not there", async () => {
    const { dialog, shells } = harness();
    for (const cwd of [path.join(dir, "no"), "relative"]) {
      expect(await shells.add(window, { name: "", args: "", cwd })).toEqual({
        reason: "folder",
      });
    }
    expect(dialog.showOpenDialog).not.toHaveBeenCalled();
  });

  it("stops at twenty and removes by id", async () => {
    const { shells, saved } = harness();
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      ids.push(
        (await shells.add(window, { name: `s${i}`, args: "", cwd: "~" })).id,
      );
    }
    expect(await shells.add(window, { name: "", args: "", cwd: "" })).toEqual({
      reason: "limit",
    });
    expect(saved()[0].cwd).toBe(os.homedir());
    shells.remove(ids[0]);
    expect(saved()).toHaveLength(19);
  });
});
