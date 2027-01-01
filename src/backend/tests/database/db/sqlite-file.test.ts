import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { openSqliteFile } from "../../../database/db/sqlite-file.js";
import { sealDatabase } from "../../fixtures/sealed-database.js";
import { SystemCrypto } from "../../../crypto/system-crypto.js";

let dir: string;
let key: Buffer;
const marker = "termix private host test fixture";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-page-test-"));
  key = crypto.randomBytes(32);
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("DATABASE_KEY", key.toString("hex"));
  vi.stubEnv("ALLOW_EMPTY_DATA_DIR", "true");
  vi.spyOn(SystemCrypto.getInstance(), "getDatabaseKey").mockImplementation(async () => key);
});

afterEach(() => {
  fs.chmodSync(dir, 0o700);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function snapshot(extra: string[] = []) {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE hosts(name TEXT); CREATE INDEX names ON hosts(name)");
  db.prepare("INSERT INTO hosts(rowid, name) VALUES (41, ?)").run(marker);
  for (const name of extra) db.prepare("INSERT INTO hosts VALUES (?)").run(name);
  const original = path.join(dir, "db.sqlite.encrypted");
  sealDatabase(db.serialize(), original, key);
  db.close();
  return fs.readFileSync(original);
}

describe("SQLite page storage", () => {
  it("starts on storage that refuses a chmod, like an SMB or FAT share", async () => {
    const refuse = vi.spyOn(fs, "chmodSync").mockImplementation(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    });
    try {
      for (const encrypted of [true, false]) {
        const { db, isNew } = await openSqliteFile(dir, encrypted);
        expect(isNew).toBe(true);
        db.close();
        fs.rmSync(path.join(dir, "db.sqlite.pages"), { force: true });
      }
    } finally {
      refuse.mockRestore();
    }
  });

  it("converts the snapshot once and keeps later edits across starts", async () => {
    const original = await snapshot();
    const { db, file } = await openSqliteFile(dir, true);
    expect(db.prepare("SELECT rowid,name FROM hosts").all()).toEqual([{ rowid: 41, name: marker }]);
    db.prepare("INSERT INTO hosts VALUES (?)").run(marker + " two");
    for (const name of [file, file + "-wal", file + "-journal"].filter(fs.existsSync)) {
      const bytes = fs.readFileSync(name);
      expect(bytes.includes(marker)).toBe(false);
      expect(bytes.includes(Buffer.from("SQLite format 3"))).toBe(false);
    }
    db.close();
    for (let boot = 0; boot < 2; boot++) {
      const reopened = await openSqliteFile(dir, true);
      expect(reopened.db.prepare("SELECT count(*) FROM hosts").pluck().get()).toBe(2);
      reopened.db.close();
    }
    expect(fs.readFileSync(path.join(dir, "db.sqlite.encrypted"))).toEqual(original);
  });

  it("can restart when the converter dies before publishing", async () => {
    const original = await snapshot();
    const script = `
      import fs from 'node:fs';
      import { openSqliteFile } from './src/backend/database/db/sqlite-file.ts';
      const rename = fs.renameSync;
      fs.renameSync = (src, dest) => {
        if (String(dest).endsWith('db.sqlite.pages')) process.kill(process.pid, 'SIGKILL');
        return rename(src, dest);
      };
      await openSqliteFile(process.env.DATA_DIR, true);
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { stdio: "ignore" });
    expect(result.signal === "SIGKILL" || (process.platform === "win32" && result.status !== 0)).toBe(true);
    expect(fs.existsSync(path.join(dir, "db.sqlite.pages"))).toBe(false);
    expect(fs.readFileSync(path.join(dir, "db.sqlite.encrypted"))).toEqual(original);
    (await openSqliteFile(dir, true)).db.close();
  });

  it("refuses a wrong key and rotates from a configured previous key", async () => {
    const {db} = await openSqliteFile(dir, true);
    db.exec("CREATE TABLE example(id INTEGER)");
    db.close();
    const old = key;
    key = crypto.randomBytes(32);
    await expect(openSqliteFile(dir, true)).rejects.toThrow("DATABASE_KEY");
    vi.stubEnv("DATABASE_KEY_PREVIOUS", old.toString("hex"));
    (await openSqliteFile(dir, true)).db.close();
    vi.stubEnv("DATABASE_KEY_PREVIOUS", "");
    (await openSqliteFile(dir, true)).db.close();
  });

  it("preserves the snapshot if the destination is full", async () => {
    const original = await snapshot();
    const stats = fs.statfsSync(dir);
    vi.spyOn(fs, "statfsSync").mockReturnValue({ ...stats, bavail: 0 });
    await expect(openSqliteFile(dir, true)).rejects.toThrow("space");
    expect(fs.readFileSync(path.join(dir, "db.sqlite.encrypted"))).toEqual(original);
    expect(fs.existsSync(path.join(dir, "db.sqlite.pages"))).toBe(false);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("preserves a read only folder", async () => {
    const original = await snapshot();
    fs.chmodSync(dir, 0o500);
    await expect(openSqliteFile(dir, true)).rejects.toThrow();
    expect(fs.readFileSync(path.join(dir, "db.sqlite.encrypted"))).toEqual(original);
  });

  it.runIf(process.platform === "linux")("uses a rollback journal on NFS", async () => {
    const stats = fs.statfsSync(dir);
    vi.spyOn(fs, "statfsSync").mockReturnValue({ ...stats, type: 0x6969 });
    const { db } = await openSqliteFile(dir, true);
    expect(db.pragma("journal_mode", { simple:true })).toBe("delete");
    db.close();
  });
});

describe("converting without losing anything", () => {
  const names = (db: Database.Database) => db.prepare("SELECT name FROM hosts ORDER BY rowid").pluck().all();
  const pages = () => path.join(dir, "db.sqlite.pages");

  /** Runs the conversion in a process that dies at the given call. */
  function dieAt(patch: string) {
    const script = `
      import fs from 'node:fs';
      const die = () => process.kill(process.pid, 'SIGKILL');
      ${patch}
      const { openSqliteFile } = await import('./src/backend/database/db/sqlite-file.ts');
      await openSqliteFile(process.env.DATA_DIR, true);
      console.log('finished');
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { encoding: "utf8" });
    expect(result.stdout).not.toContain("finished");
  }

  const before = (call: string, when: string) => `
      const real = fs.${call};
      fs.${call} = (...args) => { if (${when}) die(); return real(...args); };`;
  const after = (call: string, when: string) => `
      const real = fs.${call};
      fs.${call} = (...args) => { const out = real(...args); if (${when}) die(); return out; };`;
  const toPages = "String(args[1]).endsWith('db.sqlite.pages')";

  it.each([
    ["before the copy starts", before("mkdtempSync", "true")],
    ["before the pages get their name", before("renameSync", toPages)],
    ["right after the pages got their name", after("renameSync", toPages)],
    ["before the source is noted", before("writeFileSync", "String(args[0]).endsWith('.source')")],
  ])("a power cut %s leaves a good database", async (_name, patch) => {
    const original = await snapshot(["two"]);
    dieAt(patch);
    expect(fs.readFileSync(path.join(dir, "db.sqlite.encrypted"))).toEqual(original);
    const { db } = await openSqliteFile(dir, true);
    expect(names(db)).toEqual([marker, "two"]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    db.close();
    expect(fs.existsSync(path.join(dir, ".termix-sqlite-conversion"))).toBe(false);
  });

  it.each([
    ["while the newer pages are set aside", after("renameSync", "String(args[0]).endsWith('db.sqlite.pages')")],
    ["before the newer pages are set aside", before("renameSync", "String(args[0]).endsWith('db.sqlite.pages')")],
  ])("a power cut %s keeps both databases", async (_name, patch) => {
    await snapshot();
    const first = await openSqliteFile(dir, true);
    first.db.prepare("INSERT INTO hosts VALUES ('made on 27.1')").run();
    first.db.close();
    await snapshot(["made on 26.12"]);
    dieAt(patch);
    const again = await openSqliteFile(dir, true);
    expect(names(again.db)).toEqual([marker, "made on 26.12"]);
    again.db.close();
    const kept = new Database(path.join(dir, "db-27.1-backup.sqlite.pages"));
    kept.key(key);
    expect(names(kept)).toEqual([marker, "made on 27.1"]);
    kept.close();
  });

  it("leaves the pages in use alone when the newer 26.12 file is damaged", async () => {
    await snapshot();
    const first = await openSqliteFile(dir, true);
    first.db.prepare("INSERT INTO hosts VALUES ('made on 27.1')").run();
    first.db.close();
    const was = fs.readFileSync(pages());
    const bytes = await snapshot(["made on 26.12"]);
    bytes[bytes.length - 1] ^= 0xff;
    fs.writeFileSync(path.join(dir, "db.sqlite.encrypted"), bytes);
    await expect(openSqliteFile(dir, true)).rejects.toThrow("authentication failed");
    expect(fs.readFileSync(pages())).toEqual(was);
  });

  it("encrypts a plain database with its indexes and keeps the plain one once", async () => {
    const plain = path.join(dir, "db.sqlite");
    const old = new Database(plain);
    old.exec("CREATE TABLE hosts(name TEXT); CREATE UNIQUE INDEX names ON hosts(name)");
    old.prepare("INSERT INTO hosts VALUES (?)").run(marker);
    old.close();
    const opened = await openSqliteFile(dir, true);
    expect(opened.isNew).toBe(false);
    expect(names(opened.db)).toEqual([marker]);
    expect(opened.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index'").pluck().all()).toEqual(["names"]);
    opened.db.close();
    expect(fs.readFileSync(pages()).includes(marker)).toBe(false);
    expect(fs.existsSync(plain)).toBe(false);
    expect(fs.readdirSync(dir).filter((name) => name.includes(".migrated-"))).toHaveLength(1);
  });

  it("puts the plain database aside when the start that encrypted it was cut off", async () => {
    const plain = path.join(dir, "db.sqlite");
    const old = new Database(plain);
    old.exec("CREATE TABLE hosts(name TEXT)");
    old.prepare("INSERT INTO hosts VALUES (?)").run(marker);
    old.close();
    dieAt(before("renameSync", "String(args[1]).includes('.migrated-')"));
    expect(fs.existsSync(plain)).toBe(true);
    const opened = await openSqliteFile(dir, true);
    expect(names(opened.db)).toEqual([marker]);
    opened.db.close();
    expect(fs.existsSync(plain)).toBe(false);
    await expect(openSqliteFile(dir, false)).rejects.toThrow("DB_FILE_ENCRYPTION");
  });
});

describe("going back to 26.12 and updating again", () => {
  const names = (db: Database.Database) => db.prepare("SELECT name FROM hosts ORDER BY rowid").pluck().all();

  it("converts again when 26.12 saved its database after the conversion", async () => {
    await snapshot();
    const first = await openSqliteFile(dir, true);
    first.db.prepare("INSERT INTO hosts VALUES ('made on 27.1')").run();
    first.db.close();
    // 26.12 runs again on its own file and saves a change.
    await snapshot(["made on 26.12"]);
    const again = await openSqliteFile(dir, true);
    expect(names(again.db)).toEqual([marker, "made on 26.12"]);
    expect(again.snapshot).toBeDefined();
    again.db.close();
    const aside = path.join(dir, "db-27.1-backup.sqlite.pages");
    expect(fs.existsSync(aside)).toBe(true);
    const kept = new Database(aside);
    kept.key(key);
    expect(names(kept)).toEqual([marker, "made on 27.1"]);
    kept.close();
    // The next start keeps the new pages.
    const third = await openSqliteFile(dir, true);
    expect(names(third.db)).toEqual([marker, "made on 26.12"]);
    third.db.close();
  });

  it("keeps the pages when the 26.12 file was only copied or touched", async () => {
    await snapshot();
    const first = await openSqliteFile(dir, true);
    first.db.prepare("INSERT INTO hosts VALUES ('made on 27.1')").run();
    first.db.close();
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(dir, "db.sqlite.encrypted"), later, later);
    const again = await openSqliteFile(dir, true);
    expect(names(again.db)).toEqual([marker, "made on 27.1"]);
    again.db.close();
    expect(fs.readdirSync(dir).some((f) => f.endsWith("-backup.sqlite.pages"))).toBe(false);
  });

  it("starts watching pages converted before this check", async () => {
    await snapshot();
    (await openSqliteFile(dir, true)).db.close();
    fs.rmSync(path.join(dir, "db.sqlite.pages.source"));
    const again = await openSqliteFile(dir, true);
    expect(names(again.db)).toEqual([marker]);
    again.db.close();
    expect(fs.existsSync(path.join(dir, "db.sqlite.pages.source"))).toBe(true);
  });

  it("moves a WAL left behind by a moved database aside before converting", async () => {
    await snapshot();
    fs.writeFileSync(path.join(dir, "db.sqlite.pages-wal"), crypto.randomBytes(8192));
    fs.writeFileSync(path.join(dir, "db.sqlite.pages-shm"), crypto.randomBytes(1024));
    const opened = await openSqliteFile(dir, true);
    expect(names(opened.db)).toEqual([marker]);
    opened.db.close();
    expect(fs.existsSync(path.join(dir, "db.sqlite.pages-wal.orphan"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "db.sqlite.pages-shm.orphan"))).toBe(true);
  });

  it("leaves a plain database that 26.12 can load into memory", async () => {
    const old = new Database(path.join(dir, "db.sqlite"));
    old.exec("CREATE TABLE hosts(name TEXT)");
    old.prepare("INSERT INTO hosts VALUES (?)").run(marker);
    old.close();
    const opened = await openSqliteFile(dir, false);
    expect(opened.db.pragma("journal_mode", { simple: true })).toBe("delete");
    opened.db.prepare("INSERT INTO hosts VALUES (?)").run("made on 27.1");
    const loaded = new Database(fs.readFileSync(path.join(dir, "db.sqlite")));
    expect(names(loaded)).toEqual([marker, "made on 27.1"]);
    loaded.close();
    opened.db.close();
  });
});
