import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  adoptDataDir,
  builtInFeatureIds,
  readAdopted,
  repairPluginDataOwnership,
  writeAdopted,
  type OwnershipRepairFs,
} from "../../../../plugins/sandbox/launcher/adopt.js";
import { BUILT_IN_FEATURES } from "../../../../features/list.js";

interface Entry {
  kind: "dir" | "file" | "link";
  uid: number;
  gid: number;
  mode: number;
  nlink?: number;
}

/** A small in-memory tree, so ownership can be checked without root. */
function fakeFs(
  tree: Record<string, Entry>,
  files: Record<string, string> = {},
) {
  const chown = vi.fn();
  const chmod = vi.fn();
  const io: OwnershipRepairFs = {
    readdirSync: ((dir: string) =>
      Object.keys(tree)
        .filter((p) => path.dirname(p) === dir)
        .map((p) =>
          path.basename(p),
        )) as unknown as OwnershipRepairFs["readdirSync"],
    lstatSync: ((p: string) => {
      const e = tree[p];
      if (!e) {
        const error = new Error(`missing ${p}`) as NodeJS.ErrnoException;
        error.code = "ENOENT";
        throw error;
      }
      return {
        uid: e.uid,
        gid: e.gid,
        mode: e.mode,
        nlink: e.nlink ?? 1,
        isSymbolicLink: () => e.kind === "link",
        isDirectory: () => e.kind === "dir",
        isFile: () => e.kind === "file",
      };
    }) as unknown as OwnershipRepairFs["lstatSync"],
    lchownSync: chown as unknown as OwnershipRepairFs["lchownSync"],
    chmodSync: chmod as unknown as OwnershipRepairFs["chmodSync"],
    readFileSync: ((file: string) => {
      if (file in files) return files[file];
      const error = new Error(`missing ${file}`) as NodeJS.ErrnoException;
      error.code = "ENOENT";
      throw error;
    }) as unknown as OwnershipRepairFs["readFileSync"],
  };
  return { io, chown, chmod };
}

const root = path.join(path.sep, "data", "plugin-data", "rec");
const at = (...parts: string[]) => path.join(root, ...parts);

describe("adoptDataDir", () => {
  it("gives the plugin's user what core left in its folder", () => {
    const { io, chown, chmod } = fakeFs({
      [at("session_logs")]: { kind: "dir", uid: 1000, gid: 1000, mode: 0o700 },
      [at("session_logs", "u1")]: {
        kind: "dir",
        uid: 1000,
        gid: 1000,
        mode: 0o700,
      },
      [at("session_logs", "u1", "a.cast")]: {
        kind: "file",
        uid: 1000,
        gid: 1000,
        mode: 0o600,
      },
    });
    expect(adoptDataDir(root, 2001, 1000, io)).toBe(3);
    expect(chown).toHaveBeenCalledWith(at("session_logs"), 2001, 1000);
    expect(chown).toHaveBeenCalledWith(
      at("session_logs", "u1", "a.cast"),
      2001,
      1000,
    );
    expect(chmod).toHaveBeenCalledWith(at("session_logs"), 0o2770);
    expect(chmod).toHaveBeenCalledWith(
      at("session_logs", "u1", "a.cast"),
      0o660,
    );
  });

  it("never follows a symlink or touches a file with other hard links", () => {
    const { io, chown, chmod } = fakeFs({
      [at("escape")]: { kind: "link", uid: 2001, gid: 2001, mode: 0o777 },
      [at("linked")]: {
        kind: "file",
        uid: 0,
        gid: 0,
        mode: 0o600,
        nlink: 2,
      },
    });
    expect(adoptDataDir(root, 2001, 1000, io)).toBe(0);
    expect(chown).not.toHaveBeenCalled();
    expect(chmod).not.toHaveBeenCalled();
  });

  it("leaves what the plugin already owns alone", () => {
    const { io, chown, chmod } = fakeFs({
      [at("mine.json")]: { kind: "file", uid: 2001, gid: 1000, mode: 0o660 },
    });
    expect(adoptDataDir(root, 2001, 1000, io)).toBe(0);
    expect(chown).not.toHaveBeenCalled();
    expect(chmod).not.toHaveBeenCalled();
  });
});

describe("repairPluginDataOwnership", () => {
  const dataRoot = path.join(path.sep, "data");
  const uidFile = path.join(dataRoot, ".plugin-uids.json");
  const pluginData = path.join(dataRoot, "plugin-data");
  const pluginDataDir: Entry = {
    kind: "dir",
    uid: 1000,
    gid: 1000,
    mode: 0o711,
  };

  const core = (gid: number, builtIn: string[] = []) => ({
    uid: 1000,
    gid,
    builtIn: new Set(builtIn),
  });

  it("gives a feature that was a plugin before to core", () => {
    const { io, chown, chmod } = fakeFs(
      {
        [pluginData]: pluginDataDir,
        [root]: { kind: "dir", uid: 61023, gid: 1000, mode: 0o2770 },
        [at("session_logs")]: {
          kind: "dir",
          uid: 61023,
          gid: 1000,
          mode: 0o700,
        },
        [at("new")]: { kind: "file", uid: 1000, gid: 1000, mode: 0o600 },
      },
      { [uidFile]: JSON.stringify({ rec: 61023 }) },
    );
    expect(
      repairPluginDataOwnership(dataRoot, uidFile, core(1000, ["rec"]), io),
    ).toBe(2);
    expect(chown).toHaveBeenCalledWith(root, 1000, 1000);
    expect(chown).toHaveBeenCalledWith(at("session_logs"), 1000, 1000);
    expect(chown).not.toHaveBeenCalledWith(at("new"), 61023, 1000);
    expect(chmod).not.toHaveBeenCalled();
  });

  it("restores a plugin tree after the entrypoint resets it to core", () => {
    const { io, chown, chmod } = fakeFs(
      {
        [pluginData]: pluginDataDir,
        [root]: { kind: "dir", uid: 1000, gid: 1000, mode: 0o2770 },
        [at("config.yml")]: {
          kind: "file",
          uid: 1000,
          gid: 1000,
          mode: 0o660,
        },
        [at("nested")]: { kind: "dir", uid: 1000, gid: 1000, mode: 0o2770 },
        [at("nested", "key.pem")]: {
          kind: "file",
          uid: 1000,
          gid: 1000,
          mode: 0o600,
        },
      },
      { [uidFile]: JSON.stringify({ rec: 61023 }) },
    );
    const errors = vi.fn();

    expect(
      repairPluginDataOwnership(dataRoot, uidFile, core(1000), io, errors),
    ).toBe(4);

    expect(chown).toHaveBeenCalledWith(root, 61023, 1000);
    expect(chown).toHaveBeenCalledWith(at("config.yml"), 61023, 1000);
    expect(chown).toHaveBeenCalledWith(at("nested"), 61023, 1000);
    expect(chown).toHaveBeenCalledWith(at("nested", "key.pem"), 61023, 1000);
    expect(chmod).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it("moves the group to a new PGID", () => {
    const { io, chown } = fakeFs(
      {
        [pluginData]: pluginDataDir,
        [root]: { kind: "dir", uid: 61023, gid: 1000, mode: 0o2770 },
        [at("a")]: { kind: "file", uid: 61023, gid: 1000, mode: 0o660 },
      },
      { [uidFile]: JSON.stringify({ rec: 61023 }) },
    );
    expect(repairPluginDataOwnership(dataRoot, uidFile, core(1001), io)).toBe(
      2,
    );
    expect(chown).toHaveBeenCalledWith(root, 61023, 1001);
    expect(chown).toHaveBeenCalledWith(at("a"), 61023, 1001);
  });

  it("never follows links or takes files with other hard links", () => {
    const { io, chown } = fakeFs(
      {
        [pluginData]: pluginDataDir,
        [root]: { kind: "dir", uid: 61023, gid: 1000, mode: 0o2770 },
        [at("link")]: { kind: "link", uid: 1000, gid: 1000, mode: 0o777 },
        [at("link", "inside")]: {
          kind: "file",
          uid: 0,
          gid: 0,
          mode: 0o600,
        },
        [at("hard")]: {
          kind: "file",
          uid: 0,
          gid: 0,
          mode: 0o600,
          nlink: 2,
        },
      },
      { [uidFile]: JSON.stringify({ rec: 61023 }) },
    );
    expect(repairPluginDataOwnership(dataRoot, uidFile, core(1000), io)).toBe(
      0,
    );
    expect(chown).not.toHaveBeenCalled();
  });

  it("does nothing when the plugin data folder is a link", () => {
    const { io, chown } = fakeFs(
      {
        [pluginData]: { kind: "link", uid: 1000, gid: 1000, mode: 0o777 },
        [root]: { kind: "dir", uid: 0, gid: 0, mode: 0o755 },
        [at("a")]: { kind: "file", uid: 0, gid: 0, mode: 0o644 },
      },
      { [uidFile]: JSON.stringify({ rec: 61023 }) },
    );
    expect(repairPluginDataOwnership(dataRoot, uidFile, core(1000), io)).toBe(
      0,
    );
    expect(chown).not.toHaveBeenCalled();
  });

  it("skips malformed entries, shared uids and missing data folders", () => {
    const other = path.join(pluginData, "other");
    const { io, chown } = fakeFs(
      {
        [pluginData]: pluginDataDir,
        [root]: { kind: "dir", uid: 1000, gid: 1000, mode: 0o2770 },
        [other]: { kind: "dir", uid: 1000, gid: 1000, mode: 0o2770 },
      },
      {
        [uidFile]: JSON.stringify({
          rec: 61023,
          other: 61023,
          "bad/../id": 61001,
          low: 99,
          gone: 61002,
        }),
      },
    );
    const errors = vi.fn();

    expect(
      repairPluginDataOwnership(dataRoot, uidFile, core(1000), io, errors),
    ).toBe(0);
    expect(chown).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it("stops at the first plugin when the storage refuses owners", () => {
    const other = path.join(pluginData, "other");
    const { io, chown } = fakeFs(
      {
        [pluginData]: pluginDataDir,
        [root]: { kind: "dir", uid: 1000, gid: 1000, mode: 0o2770 },
        [other]: { kind: "dir", uid: 1000, gid: 1000, mode: 0o2770 },
      },
      { [uidFile]: JSON.stringify({ rec: 61023, other: 61024 }) },
    );
    chown.mockImplementation(() => {
      const error = new Error("refused") as NodeJS.ErrnoException;
      error.code = "EPERM";
      throw error;
    });
    const errors = vi.fn();
    expect(
      repairPluginDataOwnership(dataRoot, uidFile, core(1000), io, errors),
    ).toBe(0);
    expect(chown).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it("does nothing without an allocation table", () => {
    const { io, chown } = fakeFs({ [pluginData]: pluginDataDir });
    expect(repairPluginDataOwnership(dataRoot, uidFile, core(1000), io)).toBe(
      0,
    );
    expect(chown).not.toHaveBeenCalled();
  });
});

describe("adopted record", () => {
  it("reads back what was written and survives a missing or bad file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adopted-"));
    const file = path.join(dir, "owners.json");
    expect(readAdopted(file)).toEqual({});
    writeAdopted(file, { rec: 2001 });
    expect(readAdopted(file)).toEqual({ rec: 2001 });
    fs.writeFileSync(file, "not json");
    expect(readAdopted(file)).toEqual({});
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("builtInFeatureIds", () => {
  const features = path.resolve("src/backend/features");
  // The image has compiled files, so look for manifest.js as manifest.ts here.
  const io = {
    readdirSync: fs.readdirSync,
    existsSync: (file: fs.PathLike) =>
      fs.existsSync(String(file).replace(/\.js$/, ".ts")),
  };

  it("finds every built-in feature", () => {
    expect([...builtInFeatureIds(features, io)].sort()).toEqual(
      BUILT_IN_FEATURES.map((feature) => feature.manifest.id).sort(),
    );
  });

  it("is empty without the folder", () => {
    expect(builtInFeatureIds(path.join(features, "none")).size).toBe(0);
  });
});
