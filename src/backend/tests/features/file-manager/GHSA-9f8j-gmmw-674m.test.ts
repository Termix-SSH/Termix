import { describe, expect, it } from "vitest";
import { scanSource } from "../../../features/file-manager/transfer-scan.js";
import { listFolder } from "../../../features/file-manager/transfer-sftp-dir.js";

const stats = (folder: boolean) => ({
  isFile: () => !folder,
  isDirectory: () => folder,
  isSymbolicLink: () => false,
  mode: folder ? 0o40755 : 0o100644,
  size: 1,
  mtime: 1,
});

/** A host whose folder /app holds one file with this name. */
const host = (filename: string) => {
  const stat = (path: string, done: (e: null, s: object) => void) =>
    done(null, stats(path === "/app"));
  return {
    stat,
    lstat: stat,
    readdir: (_path: string, done: (e: null, list: object[]) => void) =>
      done(null, [
        { filename: ".", attrs: stats(true) },
        { filename: "..", attrs: stats(true) },
        { filename, attrs: stats(false) },
      ]),
  } as never;
};

const roots = [{ sourcePath: "/app", destPath: "/home/me/backup/app" }];

describe("names a host sends for a copy", () => {
  it("keeps a plain name inside the chosen folder", async () => {
    const { entries } = await scanSource(host("..a"), roots);
    expect(entries.map((entry) => entry.destPath)).toEqual([
      "/home/me/backup/app",
      "/home/me/backup/app/..a",
    ]);
  });

  it.each(["../../.ssh/authorized_keys", "a/b", "/etc/x", ""])(
    "refuses %j",
    async (name) => {
      await expect(scanSource(host(name), roots)).rejects.toThrow();
      await expect(listFolder(host(name), "/app")).rejects.toThrow();
    },
  );
});
