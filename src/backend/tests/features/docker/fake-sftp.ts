/** An in-memory sftp over a path to text map; folders are the keys' parents. */
export function fakeSftp(
  files: Map<string, string>,
  modes = new Map<string, number>(),
) {
  const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
  return {
    stat(path: string, cb: (err: Error | null, stats?: unknown) => void) {
      const data = files.get(path);
      if (data === undefined) return cb(new Error("No such file"));
      cb(null, {
        size: data.length,
        mode: 0o100000 | (modes.get(path) ?? 0o664),
      });
    },
    readFile(path: string, cb: (err: Error | null, data?: Buffer) => void) {
      cb(null, Buffer.from(files.get(path) ?? ""));
    },
    writeFile(path: string, data: string, ...rest: unknown[]) {
      files.set(path, data);
      (rest.at(-1) as (err?: Error | null) => void)();
    },
    chmod(path: string, mode: number, cb: (err?: Error | null) => void) {
      modes.set(path, mode);
      cb();
    },
    rename(from: string, to: string, cb: (err?: Error | null) => void) {
      files.set(to, files.get(from) ?? "");
      files.delete(from);
      const mode = modes.get(from);
      if (mode === undefined) modes.delete(to);
      else modes.set(to, mode);
      modes.delete(from);
      cb();
    },
    unlink(path: string, cb: (err?: Error | null) => void) {
      files.delete(path);
      cb();
    },
    readdir(path: string, cb: (err: Error | null, list?: unknown[]) => void) {
      const dirs = new Set<string>();
      for (const file of files.keys()) {
        if (dirOf(dirOf(file)) === path)
          dirs.add(dirOf(file).split("/").pop()!);
      }
      cb(
        null,
        [...dirs].map((filename) => ({
          filename,
          attrs: { isDirectory: () => true },
        })),
      );
    },
    end() {},
  };
}
