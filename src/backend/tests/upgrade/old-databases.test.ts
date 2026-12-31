import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { oldDatabase, oldEncryptionKey } from "../fixtures/old-database.js";
import { sealDatabase } from "../fixtures/sealed-database.js";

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
      const { getSqlite } = await import("../../database/db/connection.js");
      await db.initializeDatabase();
      const { runCoreBootMigrations } = await import("../../boot.js");
      await runCoreBootMigrations();
      const sqlite = getSqlite();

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

describe("what 27.1 left out of 26.12.2", () => {
  it("keeps the clock people picked and names what stopped, once", async () => {
    const sendCoreAlert = vi.fn(async (_alert: { body: string }) => 1);
    vi.doMock("../../notify/core-notify.js", () => ({ sendCoreAlert }));
    vi.stubEnv("DB_FILE_ENCRYPTION", "false");
    vi.stubEnv("ENCRYPTION_KEY", oldEncryptionKey("26.12.2"));
    vi.stubEnv("JWT_SECRET", "b".repeat(64));
    fs.writeFileSync(path.join(dir, "db.sqlite"), oldDatabase("26.12.2"));
    const db = await import("../../database/db/index.js");
    const { getSqlite } = await import("../../database/db/connection.js");
    await db.initializeDatabase();
    const sqlite = getSqlite();
    // The small fixture has none of these three plugins.
    sqlite.exec(`
      INSERT INTO plugins (id, name, version, manifest_json) VALUES ('web-endpoint', 'Web', '1.0.0', '{}');
      INSERT INTO plugin_settings (plugin_id, scope, key, value) VALUES ('web-endpoint', 'admin', 'alertDown', 'true');
      CREATE TABLE p_wake_on_lan_devices (host_id INTEGER, wake_cron TEXT NOT NULL DEFAULT '', shutdown_cron TEXT NOT NULL DEFAULT '');
      INSERT INTO p_wake_on_lan_devices SELECT id, CASE name WHEN 'nas' THEN '0 7 * * 1-5' ELSE '' END, '' FROM ssh_data;
      CREATE TABLE p_session_recording_rules (name TEXT, enabled INTEGER);
      INSERT INTO p_session_recording_rules VALUES ('Dangerous rm', 1), ('Old one', 0);
    `);

    const { runClockFormatMigration } =
      await import("../../upgrade/clock-format-migration.js");
    expect(await runClockFormatMigration()).toBe(1);
    const picked = sqlite
      .prepare(
        "SELECT date_format FROM user_preferences WHERE date_format > ''",
      )
      .pluck()
      .all() as string[];
    expect(picked.map((value) => JSON.parse(value).hour)).toEqual(["12"]);
    expect(await runClockFormatMigration()).toBe(0);

    const { tellAdminsWhatStopped } =
      await import("../../upgrade/stopped-notice.js");
    await tellAdminsWhatStopped();
    await tellAdminsWhatStopped();
    expect(sendCoreAlert).toHaveBeenCalledOnce();
    const { body } = sendCoreAlert.mock.calls[0][0];
    expect(body).toContain("Wake and shutdown schedules no longer run: nas.");
    expect(body).toContain("recordings no longer run: Dangerous rm.");
    expect(body).toContain("web pages that are down");
    expect(body).not.toContain("Proxmox");
    vi.doUnmock("../../notify/core-notify.js");
    db.closeDatabase();
  }, 30_000);

  it("says nothing on a server that had none of it", async () => {
    const sendCoreAlert = vi.fn(async () => 1);
    vi.doMock("../../notify/core-notify.js", () => ({ sendCoreAlert }));
    vi.stubEnv("DB_FILE_ENCRYPTION", "false");
    vi.stubEnv("ENCRYPTION_KEY", "c".repeat(64));
    vi.stubEnv("JWT_SECRET", "b".repeat(64));
    const db = await import("../../database/db/index.js");
    await db.initializeDatabase();
    const { tellAdminsWhatStopped } =
      await import("../../upgrade/stopped-notice.js");
    await tellAdminsWhatStopped();
    expect(sendCoreAlert).not.toHaveBeenCalled();
    vi.doUnmock("../../notify/core-notify.js");
    db.closeDatabase();
  }, 30_000);
});

describe("a 2.9.1 database", () => {
  // The lock is an empty file next to where the new database would go.
  const files = () =>
    fs.readdirSync(dir).filter((name) => name !== "db.sqlite.pages.lock");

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
    sealDatabase(
      oldDatabase("2.9.1"),
      file,
      Buffer.from("a".repeat(64), "hex"),
    );
    const before = sha256(fs.readFileSync(file));
    const listed = files();
    await refused();
    expect(sha256(fs.readFileSync(file))).toBe(before);
    expect(files()).toEqual(listed);
  });
});
