import fs from "node:fs/promises";
import path from "node:path";
import { createCurrentPluginStorageRepository } from "../../database/repositories/factory.js";
import { getPluginDataDir } from "../../plugins/paths.js";
import { manifest } from "./manifest.js";
import { adminSetting } from "./policy.js";

const ROOTS_KEY = "folders";

/** Folders that are never a place for recordings, nor anything below them. */
const SYSTEM_FOLDERS =
  process.platform === "win32"
    ? [
        process.env["SystemRoot"] || "C:\\Windows",
        process.env["ProgramFiles"] || "C:\\Program Files",
        process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
      ]
    : [
        "/bin",
        "/boot",
        "/dev",
        "/etc",
        "/lib",
        "/lib64",
        "/proc",
        "/root/.ssh",
        "/run",
        "/sbin",
        "/sys",
        "/usr",
        "/System",
        "/Library",
      ];

export type FolderProblem =
  "notAbsolute" | "notAllowed" | "notAFolder" | "notWritable";

function isInside(file: string, dir: string): boolean {
  const relative = path.relative(dir, file);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

export function dataFolder(): string {
  return path.resolve(getPluginDataDir(manifest.id));
}

/** Where a folder that may not exist yet really is, with links followed. */
async function realFolder(folder: string): Promise<string> {
  let existing = folder;
  const missing: string[] = [];
  for (;;) {
    try {
      return path.join(await fs.realpath(existing), ...missing);
    } catch (error) {
      const parent = path.dirname(existing);
      if (
        (error as NodeJS.ErrnoException).code !== "ENOENT" ||
        parent === existing
      ) {
        throw error;
      }
      // A dangling link would be followed by mkdir, so it is refused here.
      if (await fs.lstat(existing).catch(() => null)) throw error;
      missing.unshift(path.basename(existing));
      existing = parent;
    }
  }
}

/** Null when the folder can hold recordings, else what is wrong with it. */
export async function checkFolder(
  value: string,
): Promise<FolderProblem | null> {
  if (value.includes("\0") || !path.isAbsolute(value)) return "notAbsolute";
  if (value.split(/[\\/]/).includes("..")) return "notAbsolute";
  let real: string;
  try {
    real = await realFolder(path.resolve(value));
  } catch {
    return "notAllowed";
  }
  const own = await realFolder(dataFolder()).catch(() => dataFolder());
  if (!isInside(real, own)) {
    const app = await realFolder(
      path.resolve(process.env.DATA_DIR || "./db/data"),
    ).catch(() => null);
    const refused = [...SYSTEM_FOLDERS, process.cwd(), ...(app ? [app] : [])];
    if (
      real === path.parse(real).root ||
      refused.some((dir) => isInside(real, dir) || isInside(dir, real))
    ) {
      return "notAllowed";
    }
  }
  const probe = path.join(real, `.termix-write-test-${process.pid}`);
  try {
    await fs.mkdir(real, { recursive: true, mode: 0o700 });
    if (!(await fs.stat(real)).isDirectory()) return "notAFolder";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "EEXIST" || code === "ENOTDIR"
      ? "notAFolder"
      : "notWritable";
  }
  try {
    await fs.writeFile(probe, "", { flag: "wx", mode: 0o600 });
    await fs.unlink(probe);
  } catch {
    return "notWritable";
  }
  return null;
}

/** Folders recordings were ever written to, so old ones still play. */
async function knownFolders(): Promise<string[]> {
  const raw = await createCurrentPluginStorageRepository().get(
    manifest.id,
    ROOTS_KEY,
  );
  try {
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((d) => typeof d === "string") : [];
  } catch {
    return [];
  }
}

/** The folder new recordings go to. */
export async function recordingFolder(): Promise<string> {
  const chosen = String((await adminSetting<string>("folder")) ?? "").trim();
  if (!chosen) return dataFolder();
  const folder = path.resolve(chosen);
  const known = await knownFolders();
  if (!known.includes(folder)) {
    await createCurrentPluginStorageRepository().set(
      manifest.id,
      ROOTS_KEY,
      JSON.stringify([...known, folder]),
    );
  }
  return folder;
}

/**
 * The real path of a stored recording, or null when it is gone or is not
 * inside a folder recordings are kept in.
 */
export async function locate(file: string | null): Promise<string | null> {
  if (!file) return null;
  let real: string;
  try {
    real = await fs.realpath(path.resolve(file));
  } catch {
    return null;
  }
  for (const folder of [dataFolder(), ...(await knownFolders())]) {
    const root = await fs.realpath(folder).catch(() => null);
    if (root && real !== root && isInside(real, root)) return real;
  }
  return null;
}

export function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100) || "_";
}
