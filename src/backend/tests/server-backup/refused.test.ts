import fs from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  endOfEntries,
  writeEntry,
  type EntryHead,
} from "../../server-backup/container.js";
import { assertSafeDdl } from "../../server-backup/ddl-check.js";
import {
  CHUNK_BYTES,
  fileKey,
  HEADER_BYTES,
  newHeader,
  SealStream,
} from "../../server-backup/envelope.js";
import { assertSafePath } from "../../server-backup/files.js";
import { keyId } from "../../server-backup/keys.js";
import { writeBackup } from "../../server-backup/make-backup.js";
import {
  isNewer,
  restoreBackup,
  type RestoreOptions,
} from "../../server-backup/restore.js";
import { encodeRows } from "../../server-backup/rows.js";
import {
  backUp,
  fillSqlite,
  makeServer,
  PASSPHRASE,
  runAs,
  VERSION,
  writeFiles,
  type TestServer,
} from "./support.js";

let from: TestServer;
let to: TestServer;

beforeEach(() => {
  from = makeServer();
  to = makeServer();
  fs.writeFileSync(path.join(to.dir, "mine"), "live");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const { dir } of [from, to]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const everything = (dir: string) =>
  (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter((name) => fs.statSync(path.join(dir, name)).isFile())
    .sort()
    .map((name) => [name, fs.readFileSync(path.join(dir, name), "base64")]);

/** Restores, and checks a refusal left the server exactly as it was. */
async function refused(file: string, options: Partial<RestoreOptions> = {}) {
  runAs(to);
  const before = everything(to.dir);
  const error = await restoreBackup({
    dataDir: to.dir,
    file,
    passphrase: PASSPHRASE,
    version: VERSION,
    desktop: false,
    dialect: "sqlite",
    inUse: async () => false,
    by: "test",
    ...options,
  }).then(
    () => null,
    (reason: { code?: string }) => reason,
  );
  expect(everything(to.dir)).toEqual(before);
  return error?.code ?? String(error);
}

type Part = [head: EntryHead, body: Buffer[]];
const START: EntryHead = {
  type: "start",
  version: VERSION,
  dialect: "sqlite",
  flavor: "sqlite",
  desktop: false,
  createdAt: "2026-12-23T00:00:00.000Z",
  recordings: false,
  missingKeys: [],
  encryptionKeyId: "x",
};
const SETTINGS: Part = [{ type: "settings" }, []];
const fileHead = (name: string): EntryHead => ({
  type: "file",
  path: name,
  mode: 0o600,
  mtimeMs: 0,
});

/** A file sealed the right way with anything in it, as an attacker who knows the passphrase could make. */
async function forge(
  parts: Part[],
  change: (manifest: { parts: Array<Record<string, unknown>> }) => void = () =>
    undefined,
): Promise<string> {
  const file = path.join(from.dir, "forged.tmxbackup");
  const header = newHeader();
  async function* body() {
    const list: Array<Record<string, unknown>> = [];
    for (const [head, chunks] of parts) {
      const written = yield* writeEntry(head, chunks);
      if (head.type === "start") continue;
      list.push({
        type: head.type,
        name: head.path ?? head.name ?? "settings",
        ...written,
      });
    }
    const manifest = { parts: list, skipped: [] };
    change(manifest);
    yield* writeEntry({ type: "manifest" }, [
      Buffer.from(JSON.stringify(manifest)),
    ]);
    yield endOfEntries();
  }
  await pipeline(
    Readable.from(body(), { objectMode: false }),
    zlib.createGzip({ level: 1 }),
    new SealStream(header, await fileKey(PASSPHRASE, header)),
    fs.createWriteStream(file),
  );
  return file;
}

describe("a broken backup file changes nothing", () => {
  it("wrong passphrase, cut off, changed, or no backup at all", async () => {
    await fillSqlite(from);
    writeFiles(from);
    const good = await backUp(from);
    const bytes = fs.readFileSync(good);
    expect(bytes.length).toBeGreaterThan(4 * CHUNK_BYTES);
    const bad = path.join(from.dir, "bad");
    const write = (content: Buffer) => {
      fs.writeFileSync(bad, content);
      return bad;
    };

    expect(await refused(good, { passphrase: "not the passphrase" })).toBe(
      "wrongPassphrase",
    );
    const sealed = CHUNK_BYTES + 16;
    // Half way, right between two chunks, and one byte short.
    for (const length of [
      bytes.length >> 1,
      HEADER_BYTES + sealed * 2,
      bytes.length - 1,
    ]) {
      expect(await refused(write(bytes.subarray(0, length)))).toBe("damaged");
    }
    // One bit in the middle, and two whole chunks swapped.
    const flipped = Buffer.from(bytes);
    flipped[HEADER_BYTES + sealed * 2 + 100] ^= 1;
    expect(await refused(write(flipped))).toBe("damaged");
    const chunk = (n: number) =>
      bytes.subarray(
        HEADER_BYTES + sealed * n,
        HEADER_BYTES + sealed * (n + 1),
      );
    expect(
      await refused(
        write(
          Buffer.concat([
            bytes.subarray(0, HEADER_BYTES + sealed),
            chunk(2),
            chunk(1),
            bytes.subarray(HEADER_BYTES + sealed * 3),
          ]),
        ),
      ),
    ).toBe("damaged");
    // Something added at the end.
    expect(
      await refused(write(Buffer.concat([bytes, Buffer.from("more")]))),
    ).toBe("damaged");
    expect(await refused(write(Buffer.from("PK\x03\x04 a zip")))).toBe(
      "notABackup",
    );
    expect(await refused(write(Buffer.alloc(0)))).toBe("notABackup");
    const newer = Buffer.from(bytes);
    newer[8] = 2;
    expect(await refused(write(newer))).toBe("newerFormat");
    // A header that asks for a huge amount of memory for the key.
    const greedy = Buffer.from(bytes);
    greedy.writeUInt32BE(0xffffffff, 9);
    expect(await refused(write(greedy))).toBe("damaged");
  }, 60_000);

  it("a part that does not match its hash", async () => {
    const file = await forge([[START, []], SETTINGS], ({ parts }) => {
      parts[0].sha256 = "0".repeat(64);
    });
    expect(await refused(file)).toBe("damaged");
  });

  it("a part the list does not name, or one that is missing", async () => {
    const parts: Part[] = [
      [START, []],
      SETTINGS,
      [fileHead("a"), [Buffer.from("a")]],
    ];
    expect(await refused(await forge(parts, (m) => m.parts.pop()))).toBe(
      "damaged",
    );
    expect(
      await refused(await forge(parts, (m) => m.parts.push(m.parts[1]))),
    ).toBe("damaged");
  });

  it.each([
    "../outside",
    "a/../../outside",
    "/etc/cron.d/termix",
    "a//b",
    "./a",
    "",
    "a\0b",
    ".env",
    "db.sqlite.pages",
    ".restore/state.json",
    ".plugin-data-owners.json",
  ])("a file named %j", async (name) => {
    const file = await forge([
      [START, []],
      SETTINGS,
      [fileHead(name), [Buffer.from("x")]],
    ]);
    expect(await refused(file)).toBe("damaged");
    expect(fs.existsSync(path.join(to.dir, "../outside"))).toBe(false);
  });

  it("a small file that unpacks to more than there is room for", async () => {
    const zeros = Buffer.alloc(1024 * 1024);
    const file = await forge([
      [START, []],
      SETTINGS,
      [fileHead("big"), Array.from({ length: 80 }, () => zeros)],
    ]);
    expect(fs.statSync(file).size).toBeLessThan(1024 * 1024);
    // 64 MiB always stay free, so this leaves room for 10.
    vi.spyOn(fs, "statfsSync").mockReturnValue({
      bavail: 74,
      bsize: 1024 * 1024,
    } as never);
    expect(await refused(file)).toBe("noSpace");
  }, 30_000);

  it("a length that claims far more than follows", async () => {
    const file = path.join(from.dir, "claims");
    const header = newHeader();
    async function* body() {
      yield* writeEntry(START, []);
      // An entry whose head says it is 4 GiB long.
      yield Buffer.from([0x45, 0xff, 0xff, 0xff, 0xff, 0x7b]);
    }
    await pipeline(
      Readable.from(body(), { objectMode: false }),
      zlib.createGzip(),
      new SealStream(header, await fileKey(PASSPHRASE, header)),
      fs.createWriteStream(file),
    );
    expect(["damaged", "tooBig"]).toContain(await refused(file));
  });
});

describe("a backup this server cannot take", () => {
  const users = (create = "CREATE TABLE users (id TEXT)"): Part => [
    {
      type: "table",
      name: "users",
      columns: [{ name: "id", type: "TEXT" }],
      create,
      after: [],
      auto: null,
    },
    [],
  ];
  async function withUser(start: Partial<EntryHead>, table = users()) {
    const chunks: Buffer[] = [];
    async function* rows() {
      yield ["1"];
    }
    for await (const chunk of encodeRows(rows()))
      chunks.push(Buffer.from(chunk));
    return forge([
      [{ ...START, ...start } as EntryHead, []],
      SETTINGS,
      [table[0], chunks],
    ]);
  }

  it("is from a newer version, another kind of server or an older one of another database", async () => {
    expect(await refused(await withUser({ version: "27.2.0" }))).toBe(
      "newerVersion",
    );
    expect(await refused(await withUser({ desktop: true }))).toBe(
      "otherDatabase",
    );
    expect(
      await refused(
        await withUser({
          dialect: "mysql",
          flavor: "mysql",
          version: "27.0.0",
        }),
      ),
    ).toBe("otherDatabase");
  });

  it("needs a key that is not in it", async () => {
    const id = keyId(from.encryptionKey);
    const file = await withUser({
      encryptionKeyId: id,
      missingKeys: ["ENCRYPTION_KEY"],
    });
    expect(await refused(file)).toBe("keyNeeded");
    expect(await refused(file, { encryptionKey: "ab".repeat(32) })).toBe(
      "wrongKey",
    );
    expect(await refused(file, { encryptionKey: "not hex" })).toBe("wrongKey");
    vi.stubEnv("TERMIX_REQUIRE_EXTERNAL_SECRETS", "true");
    expect(
      await refused(file, {
        encryptionKey: from.encryptionKey.toString("hex"),
      }),
    ).toBe("wrongKey");
  });

  it("would run SQL that Termix never writes", async () => {
    for (const create of [
      "CREATE TABLE users AS SELECT * FROM settings",
      "ATTACH DATABASE '/tmp/x' AS x",
      "DROP TABLE users",
      "CREATE TRIGGER t AFTER INSERT ON users BEGIN SELECT 1; END",
    ]) {
      expect(await refused(await withUser({}, users(create)))).toBe(
        "unsafeContent",
      );
    }
  });

  it("has no accounts, or the server already has some", async () => {
    expect(await refused(await forge([[START, []], SETTINGS, users()]))).toBe(
      "damaged",
    );
    const file = await withUser({ encryptionKeyId: keyId(to.encryptionKey) });
    expect(await refused(file, { inUse: async () => true })).toBe("notEmpty");
    // Someone made the first account while the backup was being unpacked.
    let asked = 0;
    expect(await refused(file, { inUse: async () => ++asked > 2 })).toBe(
      "notEmpty",
    );
    expect(await refused(file, { dialect: "postgres", replace: true })).toBe(
      "notEmpty",
    );
  });
});

describe("the checks on their own", () => {
  it("compares versions with betas", () => {
    expect(isNewer("27.1.0", "27.1.0")).toBe(false);
    expect(isNewer("27.1.1", "27.1.0")).toBe(true);
    expect(isNewer("26.12.2", "27.1.0")).toBe(false);
    expect(isNewer("27.1.0-beta.2", "27.1.0-beta.1")).toBe(true);
    expect(isNewer("27.1.0-beta.2", "27.1.0")).toBe(false);
    expect(isNewer("27.1.0", "27.1.0-beta.9")).toBe(true);
  });

  it("knows the names Windows reads in its own way", () => {
    for (const name of ["C:/x", "a\\..\\b", "a:stream", "x. ", "a/.. "]) {
      expect(() => assertSafePath(name, "win32")).toThrow();
    }
    expect(() => assertSafePath("a:b\\c", "linux")).not.toThrow();
  });

  it("refuses table definitions that reach further than a table", () => {
    const refusedOn = (dialect: "postgres" | "mysql", sql: string) =>
      expect(() => assertSafeDdl(sql, dialect, "table"), sql).toThrow();
    refusedOn(
      "postgres",
      "CREATE TABLE a (b text DEFAULT pg_read_file('/etc/passwd'))",
    );
    refusedOn("postgres", "CREATE TABLE a (b text); DROP TABLE users");
    refusedOn("postgres", "CREATE TABLE a (b text) INHERITS (users)");
    refusedOn("postgres", "CREATE TABLE a (b text DEFAULT (SELECT 1))");
    refusedOn(
      "mysql",
      "CREATE TABLE `a` (`b` int) ENGINE=FEDERATED CONNECTION='mysql://x'",
    );
    refusedOn(
      "mysql",
      "CREATE TABLE `a` (`b` int) ENGINE=InnoDB DATA DIRECTORY='/tmp'",
    );
    refusedOn(
      "mysql",
      "CREATE TABLE `a` (`b` int) /*!50100 TABLESPACE x */ ENGINE=InnoDB",
    );
    expect(() =>
      assertSafeDdl("CREATE INDEX x ON a USING btree (b)", "postgres", "after"),
    ).not.toThrow();
    expect(() => assertSafeDdl("DROP INDEX x", "postgres", "after")).toThrow();
    // A very long name is read once, not once from every letter.
    const long = `CREATE TABLE a (${"b".repeat(199_000)})`;
    const started = Date.now();
    assertSafeDdl(long, "postgres", "table");
    expect(Date.now() - started).toBeLessThan(2000);
    refusedOn("postgres", "CREATE TABLE a (b text DEFAULT 1evil(2))");
  });

  it("wants a real passphrase before it reads anything", async () => {
    const options = {
      dataDir: from.dir,
      recordings: false,
      outsideKeys: false,
      version: VERSION,
      desktop: false,
    };
    const nowhere = new Writable({ write: (_c, _e, done) => done() });
    for (const passphrase of ["short", "x".repeat(1025)]) {
      await expect(
        writeBackup({ ...options, passphrase }, nowhere),
      ).rejects.toThrow(RangeError);
    }
  });
});
