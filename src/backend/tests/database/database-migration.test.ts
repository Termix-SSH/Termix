import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";

vi.mock("../../crypto/system-crypto.js", () => ({
  SystemCrypto: {
    getInstance: () => ({
      getDatabaseKey: async () => Buffer.alloc(32, 5),
      getPreviousKeys: async () => [],
    }),
  },
}));

const { DatabaseMigration } =
  await import("../../database/database-migration.js");
const { DatabaseFileEncryption } =
  await import("../../database/database-file-encryption.js");

let dir: string;
const plain = () => path.join(dir, "db.sqlite");
const encrypted = () => path.join(dir, "db.sqlite.encrypted");

function makePlainDb(rows = 3) {
  const db = new Database(plain());
  db.exec("create table notes (id integer primary key, body text)");
  const insert = db.prepare("insert into notes (body) values (?)");
  for (let i = 0; i < rows; i++) insert.run(`note ${i}`);
  db.close();
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-migrate-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("migrateDatabase", () => {
  it("encrypts the data, keeps a backup and moves the plain file aside", async () => {
    makePlainDb(4);
    const result = await new DatabaseMigration(dir).migrateDatabase();
    expect(result).toMatchObject({ success: true, migratedRows: 4 });
    expect(result.migratedTables).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(plain())).toBe(false);
    expect(fs.existsSync(result.backupPath!)).toBe(true);
    expect(fs.readdirSync(dir).some((f) => f.includes(".migrated-"))).toBe(
      true,
    );
    const buffer =
      await DatabaseFileEncryption.decryptDatabaseToBuffer(encrypted());
    const db = new Database(buffer);
    expect(db.prepare("select count(*) as n from notes").get()).toEqual({
      n: 4,
    });
    db.close();
  });

  it("reports a failure instead of throwing", async () => {
    const result = await new DatabaseMigration(dir).migrateDatabase();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Backup creation failed/);
  });
});
