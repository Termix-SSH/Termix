import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Worker } from "node:worker_threads";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_AES_ROUNDS,
  MAX_UNPACKED_BYTES,
  readKeepassFile,
  type KeepassInput,
} from "../../../features/secret-sources/keepass/read-file.js";
import { openKeepassFile } from "../../../features/secret-sources/keepass/open.js";
import { KEY_FILE, kdbxFile, kdbxweb, MASTER } from "./keepass-fixture.js";

const read = (file: Uint8Array, extra: Partial<KeepassInput> = {}) =>
  readKeepassFile({ file, masterPassword: MASTER, keyFile: "", ...extra });

const uint64 = (value: number) => kdbxweb.Int64.from(value);

describe("readKeepassFile", () => {
  it.each([3, 4] as const)(
    "reads version %i without the recycle bin or untitled entries",
    async (version) => {
      const entries = await read(await kdbxFile({ version }));
      expect(entries.map(({ path, title }) => [...path, title])).toEqual(
        expect.arrayContaining([
          ["Servers", "web/1"],
          ["Servers", "Old", "db"],
          ["note"],
        ]),
      );
      expect(entries).toHaveLength(3);
      const web = entries.find((entry) => entry.title === "web/1")!;
      // Notes is empty, so it is left out.
      expect(Object.fromEntries(web.fields)).toEqual({
        Title: "web/1",
        UserName: "root",
        Password: "s3cret-value",
        Api: "key-123",
      });
    },
  );

  it("opens with a key file, and says when a part of the login is wrong", async () => {
    const file = await kdbxFile({ keyFile: true });
    expect(await read(file, { keyFile: KEY_FILE })).toHaveLength(3);
    const wrong = "The KeePass master password or key file is wrong";
    await expect(read(file)).rejects.toThrow(wrong);
    await expect(
      read(file, { keyFile: KEY_FILE, masterPassword: "no" }),
    ).rejects.toThrow(wrong);
  });

  it("keeps passwords right in a file with attachments and history", async () => {
    const file = await kdbxFile({
      version: 3,
      change: async (db) => {
        const entry = db
          .getDefaultGroup()
          .groups.find((group) => group.name === "Servers")!.entries[0];
        entry.pushHistory();
        entry.fields.set(
          "Password",
          kdbxweb.ProtectedValue.fromString("newer"),
        );
        entry.binaries.set(
          "a.txt",
          await db.createBinary(
            kdbxweb.ProtectedValue.fromString("attachment"),
          ),
        );
      },
    });
    const entries = await read(file);
    const field = (title: string) =>
      entries.find((entry) => entry.title === title)?.fields.get("Password");
    expect(field("web/1")).toBe("newer");
    expect(field("db")).toBe("old-pw");
  });

  it("refuses something that is not a KeePass file", async () => {
    await expect(read(Buffer.from("<html>".repeat(50)))).rejects.toThrow(
      "not a KeePass database",
    );
    await expect(read(Buffer.alloc(0))).rejects.toThrow(/KeePass/);
    const file = await kdbxFile();
    await expect(read(file.subarray(0, 60))).rejects.toThrow(/KeePass/);
  });
});

describe("what a file may cost to open", () => {
  const tooMuch = "asks for more work to open than Termix allows";

  const sha256 = (data: Buffer) => createHash("sha256").update(data).digest();

  /** A saved file with one number of its header changed, checksum included. */
  function withNumber(file: Buffer, key: string, value: bigint): Buffer {
    const changed = Buffer.from(file);
    // A variant dictionary item: key length, key, value length, value.
    const name = Buffer.concat([
      Buffer.from([key.length, 0, 0, 0]),
      Buffer.from(key),
      Buffer.from([8, 0, 0, 0]),
    ]);
    const at = changed.indexOf(name);
    expect(at).toBeGreaterThan(0);
    changed.writeBigUInt64LE(value, at + name.length);
    // The header ends where its own SHA-256 starts.
    let end = at;
    while (!sha256(file.subarray(0, end)).equals(file.subarray(end, end + 32)))
      end++;
    sha256(changed.subarray(0, end)).copy(changed, end);
    return changed;
  }

  it("refuses Argon2 settings over the limits before running them", async () => {
    const file = await kdbxFile();
    const gib = 1024n * 1024n * 1024n;
    for (const [key, value] of [
      ["M", 4n * gib],
      ["M", 2n ** 63n],
      ["I", 2n ** 40n],
    ] as const) {
      const started = Date.now();
      await expect(read(withNumber(file, key, value))).rejects.toThrow(tooMuch);
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });

  it("refuses AES rounds over the limit in both versions", async () => {
    const v3 = await kdbxFile({ version: 3 });
    // Header field 6, eight bytes long, after the 1000 the fixture set.
    const at = v3.indexOf(Buffer.from([6, 8, 0, 0xe8, 3]));
    expect(at).toBeGreaterThan(0);
    v3.writeBigUInt64LE(BigInt(MAX_AES_ROUNDS) + 1n, at + 3);
    await expect(read(v3)).rejects.toThrow(tooMuch);

    const v4 = await kdbxFile({
      change: (db) => {
        db.setKdf(kdbxweb.Consts.KdfId.Aes);
        db.header.kdfParameters!.set(
          "R",
          kdbxweb.VarDictionary.ValueType.UInt64,
          uint64(1000),
        );
      },
    });
    expect(await read(v4)).toHaveLength(3);
    await expect(
      read(withNumber(v4, "R", BigInt(MAX_AES_ROUNDS) + 1n)),
    ).rejects.toThrow(tooMuch);
  });

  it.each([3, 4] as const)(
    "refuses a version %i file that unpacks to too much",
    async (version) => {
      const file = await kdbxFile({
        version,
        change: (db) => {
          db.getDefaultGroup().notes = "a".repeat(MAX_UNPACKED_BYTES);
        },
      });
      expect(file.length).toBeLessThan(MAX_UNPACKED_BYTES / 100);
      await expect(read(file)).rejects.toThrow("too large when unpacked");
    },
  );
});

describe("openKeepassFile", () => {
  const input: KeepassInput = {
    file: new Uint8Array(),
    masterPassword: "",
    keyFile: "",
  };
  /** A thread that does what the test says. */
  function thread(act: (worker: EventEmitter) => void = () => {}) {
    const worker = Object.assign(new EventEmitter(), {
      terminate: vi.fn(async () => 0),
    });
    setImmediate(() => act(worker));
    return worker as unknown as Worker & typeof worker;
  }

  it("gives the entries, or the reason, and always ends the thread", async () => {
    const entry = { id: "1", path: [], title: "a", fields: new Map() };
    const good = thread((w) => w.emit("message", { entries: [entry] }));
    expect(await openKeepassFile(input, () => good)).toEqual([entry]);
    expect(good.terminate).toHaveBeenCalled();

    const bad = thread((w) => w.emit("message", { error: "no" }));
    await expect(openKeepassFile(input, () => bad)).rejects.toThrow("no");
    expect(bad.terminate).toHaveBeenCalled();
  });

  it("does not repeat what a crashed thread said", async () => {
    for (const act of [
      (w: EventEmitter) => w.emit("error", new Error("heap: s3cret")),
      (w: EventEmitter) => w.emit("exit", 1),
    ]) {
      await expect(openKeepassFile(input, () => thread(act))).rejects.toThrow(
        /^The KeePass file could not be opened$/,
      );
    }
  });

  it("stops a file that takes too long", async () => {
    const slow = thread();
    await expect(openKeepassFile(input, () => slow, 20)).rejects.toThrow(
      "took too long",
    );
    expect(slow.terminate).toHaveBeenCalled();
  });

  it("opens two files at once and keeps the rest waiting", async () => {
    const workers: Array<ReturnType<typeof thread>> = [];
    const start = () => {
      workers.push(thread());
      return workers.at(-1)!;
    };
    const all = [1, 2, 3].map(() => openKeepassFile(input, start));
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    workers[0].emit("message", { entries: [] });
    await all[0];
    await vi.waitFor(() => expect(workers).toHaveLength(3));
    for (const worker of workers) worker.emit("message", { entries: [] });
    expect(await Promise.all(all)).toEqual([[], [], []]);
  });
});
