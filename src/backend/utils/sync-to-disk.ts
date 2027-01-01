import fs from "node:fs";
import path from "node:path";

/** Waits until a file is on the disk, so a power cut can't empty it later. */
export function syncFile(file: string): void {
  const handle = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
}

/** Renames a finished file into place and makes both the file and its name last. */
export function publishFile(from: string, to: string): void {
  syncFile(from);
  fs.renameSync(from, to);
  // Windows can't open a folder, and keeps its names safe by itself.
  if (process.platform === "win32") return;
  const folder = fs.openSync(path.dirname(to), "r");
  try {
    fs.fsyncSync(folder);
  } catch {
    // Some network folders refuse this.
  } finally {
    fs.closeSync(folder);
  }
}

/** Storage without file modes (SMB, FAT and some NAS shares) refuses a chmod. */
export function setModeIfSupported(file: string, mode: number): void {
  try {
    fs.chmodSync(file, mode);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (!["EPERM", "ENOTSUP", "ENOSYS", "EINVAL"].includes(code)) throw error;
  }
}
