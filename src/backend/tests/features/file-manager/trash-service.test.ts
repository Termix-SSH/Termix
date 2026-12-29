import { describe, expect, it, vi } from "vitest";
import type { SFTPWrapper } from "ssh2";
import {
  listTrash,
  moveManyToTrash,
  moveToTrash,
  permanentlyDeleteTrashItem,
  restoreTrashItem,
} from "../../../features/file-manager/trash-service.js";

/** An in-memory SFTP channel that counts every request. */
function fakeSftp() {
  const dirs = new Set(["/", "/home", "/home/me"]);
  const files = new Map<string, Buffer>([["/home/me/a.txt", Buffer.from("a")]]);
  const calls: string[] = [];
  const stats = (target: string) =>
    dirs.has(target) || files.has(target)
      ? {
          isDirectory: () => dirs.has(target),
          size: files.get(target)?.length ?? 0,
        }
      : null;
  const sftp = {
    realpath: vi.fn((_p: string, done: (e?: Error, v?: string) => void) => {
      calls.push("realpath");
      done(undefined, "/home/me");
    }),
    stat: vi.fn((target: string, done: (e?: Error, v?: unknown) => void) => {
      calls.push("stat");
      const found = stats(target);
      done(found ? undefined : new Error("ENOENT"), found ?? undefined);
    }),
    lstat: vi.fn((target: string, done: (e?: Error, v?: unknown) => void) => {
      calls.push("lstat");
      const found = stats(target);
      done(
        found ? undefined : Object.assign(new Error("ENOENT"), { code: 2 }),
        found ?? undefined,
      );
    }),
    chmod: vi.fn((_p: string, _mode: number, done: () => void) => done()),
    mkdir: vi.fn((target: string, done: (e?: Error) => void) => {
      calls.push("mkdir");
      dirs.add(target);
      done();
    }),
    rename: vi.fn((from: string, to: string, done: (e?: Error) => void) => {
      calls.push("rename");
      files.set(to, files.get(from)!);
      files.delete(from);
      done();
    }),
    writeFile: vi.fn(
      (target: string, data: string, done: (e?: Error) => void) => {
        calls.push("writeFile");
        files.set(target, Buffer.from(data));
        done();
      },
    ),
    readdir: vi.fn((target: string, done: (e?: Error, v?: unknown) => void) => {
      calls.push("readdir");
      const prefix = `${target}/`;
      done(
        undefined,
        [...files.keys()]
          .filter((name) => name.startsWith(prefix))
          .map((name) => ({ filename: name.slice(prefix.length) })),
      );
    }),
    readFile: vi.fn((target: string, done: (e?: Error, v?: Buffer) => void) => {
      calls.push("readFile");
      done(undefined, files.get(target));
    }),
    unlink: vi.fn((target: string, done: (e?: Error) => void) => {
      calls.push("unlink");
      files.delete(target);
      done();
    }),
  };
  return { sftp: sftp as unknown as SFTPWrapper, calls, files, dirs };
}

describe("trash", () => {
  it("never runs more moves at once than the limit", async () => {
    const { sftp, files } = fakeSftp();
    const paths = Array.from({ length: 20 }, (_, i) => `/home/me/f${i}.txt`);
    for (const p of paths) files.set(p, Buffer.from("x"));
    let running = 0;
    let peak = 0;
    const rename = sftp.rename as unknown as (
      from: string,
      to: string,
      done: (e?: Error) => void,
    ) => void;
    const original = rename.bind(sftp);
    (sftp as unknown as { rename: typeof rename }).rename = (f, t, d) => {
      peak = Math.max(peak, ++running);
      setTimeout(() => {
        running--;
        original(f, t, d);
      }, 2);
    };
    const results = await moveManyToTrash(sftp, paths, 4);
    expect(results.every((r) => r.item)).toBe(true);
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
  });

  it("moves many paths, keeps input order and isolates failures", async () => {
    const { sftp, files } = fakeSftp();
    files.set("/home/me/b.txt", Buffer.from("b"));
    const results = await moveManyToTrash(
      sftp,
      ["/home/me/a.txt", "/home/me/missing.txt", "/home/me/b.txt"],
      2,
    );
    expect(results.map((r) => r.path)).toEqual([
      "/home/me/a.txt",
      "/home/me/missing.txt",
      "/home/me/b.txt",
    ]);
    expect(results[0].item).toBeDefined();
    expect(results[1].error).toBeDefined();
    expect(results[2].item).toBeDefined();
    expect(files.has("/home/me/a.txt")).toBe(false);
  });

  it("leaves an item on another filesystem where it is", async () => {
    const { sftp, files } = fakeSftp();
    // SFTP rename cannot cross filesystems; servers answer with a bare failure.
    (sftp as unknown as { rename: unknown }).rename = vi.fn(
      (_from: string, _to: string, done: (e?: Error) => void) =>
        done(new Error("Failure")),
    );
    const results = await moveManyToTrash(sftp, ["/home/me/a.txt"], 1);
    expect(results).toEqual([{ path: "/home/me/a.txt", error: "Failure" }]);
    expect(files.has("/home/me/a.txt")).toBe(true);
    // No note about it stays in the trash either.
    expect([...files.keys()]).toEqual(["/home/me/a.txt"]);
  });

  it("finds the trash folders once per channel", async () => {
    const { sftp, calls, files } = fakeSftp();
    files.set("/home/me/b.txt", Buffer.from("b"));

    await moveToTrash(sftp, "/home/me/a.txt");
    const first = calls.length;
    calls.length = 0;
    await moveToTrash(sftp, "/home/me/b.txt");

    expect(calls.filter((call) => call === "realpath")).toHaveLength(0);
    expect(calls.filter((call) => call === "mkdir")).toHaveLength(0);
    // lstat, the metadata write and the rename.
    expect(calls.length).toBeLessThan(first);
    expect(calls).toEqual(["lstat", "writeFile", "rename"]);
  });

  it("lists what was moved", async () => {
    const { sftp } = fakeSftp();
    const item = await moveToTrash(sftp, "/home/me/a.txt");
    expect(await listTrash(sftp, 7)).toEqual([item]);
  });

  describe("a link that points nowhere from the trash", () => {
    const missing = () => Object.assign(new Error("No such file"), { code: 2 });

    // stat follows a link and fails, lstat finds the link itself.
    async function trashedLink() {
      const fake = fakeSftp();
      const { sftp, files, dirs } = fake;
      const links = new Set(["/home/me/current"]);
      files.set("/home/me/current", Buffer.from("releases/5"));
      const answer =
        (followed: boolean) =>
        (target: string, done: (e?: Error, v?: unknown) => void) => {
          const isLink = links.has(target) || target.includes("/files/");
          return (files.has(target) && !(followed && isLink)) ||
            dirs.has(target)
            ? done(undefined, { isDirectory: () => dirs.has(target), size: 1 })
            : done(missing());
        };
      Object.assign(sftp, { stat: answer(true), lstat: answer(false) });
      return { ...fake, item: await moveToTrash(sftp, "/home/me/current") };
    }

    it("is listed and can be restored", async () => {
      const { sftp, files, item } = await trashedLink();
      expect(await listTrash(sftp, 7)).toEqual([item]);
      await restoreTrashItem(sftp, item.id);
      expect([...files.keys()]).toContain("/home/me/current");
      expect(await listTrash(sftp, 7)).toEqual([]);
    });

    it("is removed when it is deleted for good", async () => {
      const { sftp, files, item } = await trashedLink();
      await permanentlyDeleteTrashItem(sftp, item.id);
      expect([...files.keys()]).toEqual(["/home/me/a.txt"]);
    });
  });

  it("keeps an item it cannot look up right now", async () => {
    const { sftp } = fakeSftp();
    const item = await moveToTrash(sftp, "/home/me/a.txt");
    const { stat, lstat } = sftp;
    const fail = (_target: string, done: (e?: Error) => void) =>
      done(Object.assign(new Error("Failure"), { code: 4 }));
    Object.assign(sftp, { stat: fail, lstat: fail });
    expect(await listTrash(sftp, 7)).toEqual([]);
    Object.assign(sftp, { stat, lstat });
    expect(await listTrash(sftp, 7)).toEqual([item]);
  });

  it("survives making the trash folders for the first time", async () => {
    const { sftp, dirs } = fakeSftp();
    // Real SFTP servers refuse to make a folder that exists, with "Failure".
    (sftp as unknown as { mkdir: unknown }).mkdir = (
      target: string,
      done: (e?: Error) => void,
    ) => {
      if (dirs.has(target)) return done(new Error("Failure"));
      dirs.add(target);
      done();
    };

    await expect(moveToTrash(sftp, "/home/me/a.txt")).resolves.toMatchObject({
      name: "a.txt",
    });
  });
});
