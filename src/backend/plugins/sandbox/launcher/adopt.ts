import fs from "node:fs";
import path from "node:path";
import { isPluginId, UID_FIRST, UID_LAST } from "./policy.js";

export type AdoptFs = Pick<
  typeof fs,
  "lstatSync" | "readdirSync" | "lchownSync" | "chmodSync"
>;

export type OwnershipRepairFs = AdoptFs & Pick<typeof fs, "readFileSync">;

/**
 * Hands a plugin's user what is already in its data folder: files core made
 * there before plugins ran as their own users. Symlinks are never followed and
 * a file with other hard links is left alone, so a plugin can't use this to
 * take over a file outside its folder. Call it while the plugin is stopped.
 * Returns how many entries changed.
 */
export function adoptDataDir(
  dir: string,
  uid: number,
  gid: number,
  io: AdoptFs = fs,
): number {
  let changed = 0;
  const fix = (file: string, stat: fs.Stats, mode: number) => {
    if (stat.uid !== uid || stat.gid !== gid) {
      io.lchownSync(file, uid, gid);
      changed++;
    }
    if ((stat.mode & 0o7777) !== mode) io.chmodSync(file, mode);
  };
  const walk = (current: string) => {
    for (const name of io.readdirSync(current)) {
      const full = path.join(current, name);
      const stat = io.lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        fix(full, stat, 0o2770);
        walk(full);
      } else if (stat.isFile() && stat.nlink === 1) {
        // Core's group keeps read and write, like files the plugin makes.
        fix(full, stat, (stat.mode | 0o660) & 0o770);
      }
    }
  };
  walk(dir);
  return changed;
}

/**
 * Ownership-only counterpart to adoption for entries Docker's entrypoint
 * reset. Modes are deliberately left alone: a plugin may tighten its own
 * files after adoption, and a restart must not reopen them.
 */
function repairOwnershipTree(
  dir: string,
  uid: number,
  gid: number,
  io: AdoptFs,
): number {
  let changed = 0;
  for (const name of io.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = io.lstatSync(full);
    if (stat.isSymbolicLink()) continue;
    if (!stat.isDirectory() && !(stat.isFile() && stat.nlink === 1)) continue;
    if (stat.uid !== uid || stat.gid !== gid) {
      io.lchownSync(full, uid, gid);
      changed++;
    }
    if (stat.isDirectory()) changed += repairOwnershipTree(full, uid, gid, io);
  }
  return changed;
}

/**
 * Restores every allocated plugin data owner after Docker's entrypoint has
 * recursively reset the data volume to core's user. Like adoption, symlinks
 * and files with other hard links are left alone. Repairs are best-effort:
 * one unreadable or unownable tree must not keep the rest, or core, down.
 */
export function repairPluginDataOwnership(
  dataRoot: string,
  uidFile: string,
  coreGid: number,
  io: OwnershipRepairFs = fs,
  onError: (pluginId: string, error: unknown) => void = () => {},
): number {
  let table: unknown;
  try {
    table = JSON.parse(io.readFileSync(uidFile, "utf8"));
  } catch {
    return 0;
  }
  if (!table || typeof table !== "object" || Array.isArray(table)) return 0;

  let changed = 0;
  for (const [pluginId, uid] of Object.entries(table)) {
    if (
      !isPluginId(pluginId) ||
      !Number.isInteger(uid) ||
      uid < UID_FIRST ||
      uid > UID_LAST
    ) {
      continue;
    }
    const dataDir = path.join(dataRoot, "plugin-data", pluginId);
    let stat: fs.Stats;
    try {
      stat = io.lstatSync(dataDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        onError(pluginId, error);
      }
      continue;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;

    try {
      if (stat.uid !== uid || stat.gid !== coreGid) {
        io.lchownSync(dataDir, uid, coreGid);
        changed++;
      }
      changed += repairOwnershipTree(dataDir, uid, coreGid, io);
    } catch (error) {
      onError(pluginId, error);
    }
  }
  return changed;
}

/** Plugin ids whose data folder was handed over, with the uid it went to. */
export function readAdopted(file: string): Record<string, number> {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}

export function writeAdopted(file: string, map: Record<string, number>): void {
  fs.writeFileSync(file, JSON.stringify(map), { mode: 0o600 });
}
