import fs from "node:fs";
import path from "node:path";
import { isPluginId, isPluginUid } from "./policy.js";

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
 * Ids of the features built into core: the folders under features/ with a
 * manifest. Read from disk, so the root launcher loads none of their code.
 */
export function builtInFeatureIds(
  featuresDir: string,
  io: Pick<typeof fs, "readdirSync" | "existsSync"> = fs,
): ReadonlySet<string> {
  try {
    return new Set(
      io
        .readdirSync(featuresDir)
        .filter((id) =>
          io.existsSync(path.join(featuresDir, id, "manifest.js")),
        ),
    );
  } catch {
    return new Set();
  }
}

export interface CoreOwner {
  uid: number;
  gid: number;
  builtIn: ReadonlySet<string>;
}

/**
 * Gives every allocated plugin its data folder back, with core's group. Older
 * images reset it to core's user on each start, and a new PGID leaves the old
 * group. A feature that was a plugin before runs as core now, so its folder
 * goes to core's user. Run as root before core starts. Like adoption, symlinks and files
 * with other hard links are left alone. One tree that fails never keeps the
 * rest, or core, down.
 */
export function repairPluginDataOwnership(
  dataRoot: string,
  uidFile: string,
  core: CoreOwner,
  io: OwnershipRepairFs = fs,
  onError: (pluginId: string, error: unknown) => void = () => {},
): number {
  // Core's user owns the data folder, so the folder holding every plugin's
  // data must be a real one before root walks into it.
  const pluginData = path.join(dataRoot, "plugin-data");
  try {
    if (!isRealDirectory(io.lstatSync(pluginData))) return 0;
  } catch {
    return 0;
  }

  let changed = 0;
  for (const [pluginId, uid] of allocatedUids(uidFile, io)) {
    const owner = core.builtIn.has(pluginId) ? core.uid : uid;
    const dataDir = path.join(pluginData, pluginId);
    try {
      const stat = io.lstatSync(dataDir);
      if (!isRealDirectory(stat)) continue;
      if (stat.uid !== owner || stat.gid !== core.gid) {
        io.lchownSync(dataDir, owner, core.gid);
        changed++;
      }
      changed += repairOwnershipTree(dataDir, owner, core.gid, io);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") continue;
      onError(pluginId, error);
      // Storage that refuses owners refuses them for every plugin.
      if (code === "EPERM" || code === "EINVAL") break;
    }
  }
  return changed;
}

function isRealDirectory(stat: fs.Stats): boolean {
  return stat.isDirectory() && !stat.isSymbolicLink();
}

/** Plugin ids with the user each got. One two plugins share is left out. */
function allocatedUids(
  uidFile: string,
  io: OwnershipRepairFs,
): Array<[pluginId: string, uid: number]> {
  let table: unknown;
  try {
    table = JSON.parse(io.readFileSync(uidFile, "utf8"));
  } catch {
    return [];
  }
  if (!table || typeof table !== "object" || Array.isArray(table)) return [];
  const entries = Object.entries(table as Record<string, unknown>);
  const uses = new Map<unknown, number>();
  for (const [, uid] of entries) uses.set(uid, (uses.get(uid) ?? 0) + 1);
  return entries.filter(
    (entry): entry is [string, number] =>
      isPluginId(entry[0]) && isPluginUid(entry[1]) && uses.get(entry[1]) === 1,
  );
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
