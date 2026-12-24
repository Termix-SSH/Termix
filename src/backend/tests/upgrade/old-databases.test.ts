import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { oldDatabase, oldEncryptionKey } from "../fixtures/old-database.js";

/** Databases real releases left behind, opened by this version. */

const DEPLOY_PASSWORD =
  "1079719404d627d7dcef990622570da2262e31e500ac446549d149d09240d65a";
const sha256 = (data: string | Buffer) =>
  crypto.createHash("sha256").update(data).digest("hex");

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-old-db-"));
  vi.resetModules();
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("ALLOW_EMPTY_DATA_DIR", "true");
  vi.stubEnv("VERSION", "27.1.0");
  vi.stubEnv("DATABASE_KEY", "a".repeat(64));
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

function counts(db: Database.Database): Record<string, number> {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('sessions', 'settings')",
    )
    .pluck()
    .all() as string[];
  return Object.fromEntries(
    tables.map((name) => [
      name,
      db.prepare(`SELECT count(*) FROM "${name}"`).pluck().get() as number,
    ]),
  );
}

describe("databases from 26.10 and newer", () => {
  it.each(["26.10.0", "26.11.3", "26.12.2"] as const)(
    "opens %s with every row and a readable login",
    async (version) => {
      vi.stubEnv("DB_FILE_ENCRYPTION", "false");
      vi.stubEnv("ENCRYPTION_KEY", oldEncryptionKey(version));
      vi.stubEnv("JWT_SECRET", "b".repeat(64));
      const file = path.join(dir, "db.sqlite");
      fs.writeFileSync(file, oldDatabase(version));
      const old = new Database(file, { readonly: true });
      const before = counts(old);
      old.close();

      const db = await import("../../database/db/index.js");
      await db.initializeDatabase();
      const { runCoreBootMigrations } = await import("../../boot.js");
      await runCoreBootMigrations();
      const sqlite = db.getSqlite();

      const after = counts(sqlite);
      for (const [table, count] of Object.entries(before)) {
        // The four ready made roles are new in an old database.
        const made = ["roles", "rbac_applied_defaults"].includes(table) ? 4 : 0;
        expect(after[table], table).toBe(count + made);
      }
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);

      const { dropMovedColumns } =
        await import("../../upgrade/retired-columns.js");
      await dropMovedColumns();
      const columns = sqlite
        .prepare(
          "SELECT name FROM pragma_table_info('ssh_data') UNION ALL SELECT name FROM pragma_table_info('host_access')",
        )
        .pluck()
        .all();
      expect(columns).not.toContain("domain");
      expect(columns).not.toContain("override_credential_id");

      const row = sqlite
        .prepare(
          "SELECT * FROM ssh_credentials WHERE name = 'prod-deploy-password'",
        )
        .get() as Record<string, unknown> & { user_id: string };
      const { DataCrypto } = await import("../../crypto/data-crypto.js");
      const login = DataCrypto.decryptRecordForUser(
        "ssh_credentials",
        row,
        row.user_id,
      );
      expect(sha256(String(login?.password))).toBe(DEPLOY_PASSWORD);
      db.closeDatabase();
    },
    30_000,
  );
});

describe("a 2.9.1 database", () => {
  const files = () => fs.readdirSync(dir).sort();

  async function refused() {
    const { TOO_OLD_DATABASE_ERROR } =
      await import("../../database/db/upgrade-guard.js");
    const db = await import("../../database/db/index.js");
    await expect(db.initializeDatabase()).rejects.toThrow(
      TOO_OLD_DATABASE_ERROR,
    );
    db.closeDatabase();
  }

  it("is refused and left as it was when plain", async () => {
    vi.stubEnv("DB_FILE_ENCRYPTION", "false");
    const file = path.join(dir, "db.sqlite");
    fs.writeFileSync(file, oldDatabase("2.9.1"));
    const before = sha256(fs.readFileSync(file));
    await refused();
    expect(sha256(fs.readFileSync(file))).toBe(before);
    expect(files()).toEqual(["db.sqlite"]);
  });

  it("is refused before a plain file is encrypted", async () => {
    const file = path.join(dir, "db.sqlite");
    fs.writeFileSync(file, oldDatabase("2.9.1"));
    const before = sha256(fs.readFileSync(file));
    await refused();
    expect(sha256(fs.readFileSync(file))).toBe(before);
    expect(files()).toEqual(["db.sqlite"]);
  });

  it("is refused before the encrypted file is converted", async () => {
    const file = path.join(dir, "db.sqlite.encrypted");
    const { DatabaseFileEncryption } =
      await import("../../database/database-file-encryption.js");
    await DatabaseFileEncryption.encryptDatabaseFromBuffer(
      oldDatabase("2.9.1"),
      file,
    );
    const before = sha256(fs.readFileSync(file));
    const listed = files();
    await refused();
    expect(sha256(fs.readFileSync(file))).toBe(before);
    expect(files()).toEqual(listed);
  });
});
