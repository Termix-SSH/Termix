/**
 * The 2.8 columns go once nothing is left in them, and stay while an account
 * that has not signed in since still has a login or a TOTP secret there.
 * scripts/upgrade-check.mjs does the same on real Postgres and MySQL.
 */

import crypto from "node:crypto";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: null as unknown,
  keys: new Map<string, Buffer>(),
  settings: new Map<string, string>(),
}));

vi.mock("../../database/db/connection.js", () => ({ getDb: () => h.db }));
vi.mock("../../crypto/data-crypto.js", () => ({
  DataCrypto: { getUserDataKey: (userId: string) => h.keys.get(userId) },
}));
vi.mock("../../plugins/plugin-seal.js", () => ({
  sealForPlugin: async (_id: string, value: string) => value,
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => h.settings.get(key) ?? null,
  }),
}));

const { dropMovedColumns } = await import("../../upgrade/retired-columns.js");
const { runTotpMigration } = await import("../../upgrade/totp-migration.js");

let sqlite: Database.Database;

function columns(table: string): string[] {
  return sqlite
    .prepare("SELECT name FROM pragma_table_info(?)")
    .pluck()
    .all(table) as string[];
}

beforeEach(() => {
  h.keys.clear();
  h.settings.clear();
  sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT);
    CREATE TABLE ssh_credentials (id INTEGER PRIMARY KEY);
    CREATE TABLE ssh_data (id INTEGER PRIMARY KEY, user_id TEXT, name TEXT, domain TEXT);
    CREATE TABLE user_second_factors (
      user_id TEXT, plugin_id TEXT, factor_id TEXT,
      UNIQUE (user_id, plugin_id, factor_id)
    );
    CREATE TABLE p_totp_enrollments (
      user_id TEXT PRIMARY KEY, secret TEXT, backup_codes TEXT
    );
    INSERT INTO users (id, username) VALUES ('a', 'a'), ('b', 'b');
    INSERT INTO ssh_data (id, user_id, name, domain) VALUES (1, 'a', 'one', 'OLD'), (2, 'b', 'two', NULL);
  `);
  h.db = drizzle(sqlite);
});

function addOldColumns() {
  for (const protocol of ["rdp", "vnc", "telnet"]) {
    sqlite.exec(`
      ALTER TABLE ssh_data ADD COLUMN ${protocol}_user TEXT;
      ALTER TABLE ssh_data ADD COLUMN ${protocol}_password TEXT;
      ALTER TABLE ssh_data ADD COLUMN ${protocol}_auth_type TEXT;
      ALTER TABLE ssh_data ADD COLUMN ${protocol}_credential_id INTEGER
        REFERENCES ssh_credentials(id) ON DELETE SET NULL;
    `);
  }
  sqlite.exec(`
    ALTER TABLE ssh_data ADD COLUMN rdp_domain TEXT;
    ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN totp_secret TEXT;
    ALTER TABLE users ADD COLUMN totp_backup_codes TEXT;
  `);
}

describe("dropMovedColumns", () => {
  it("drops the login columns once every owner's logins moved", async () => {
    addOldColumns();
    h.settings.set("protocol_auth_copied_v1:a", "done");
    await dropMovedColumns();
    expect(columns("ssh_data")).toContain("rdp_user");
    expect(columns("ssh_data")).toContain("domain");

    h.settings.set("protocol_auth_copied_v1:b", "done");
    await dropMovedColumns();
    expect(columns("ssh_data")).toEqual(["id", "user_id", "name"]);
    expect(sqlite.prepare("SELECT count(*) FROM ssh_data").pluck().get()).toBe(
      2,
    );
    // A second run finds nothing to do.
    await dropMovedColumns();
  });

  it("drops nothing when the database fails while it looks", async () => {
    addOldColumns();
    const all = (h.db as { all: (query: unknown) => unknown }).all.bind(h.db);
    let asked = 0;
    // The login columns can't be read for a moment, domain can.
    (h.db as { all: unknown }).all = (query: unknown) => {
      if (++asked <= 13) throw new Error("Connection terminated");
      return all(query);
    };
    await dropMovedColumns();
    expect(columns("ssh_data")).toContain("rdp_password");
    expect(columns("ssh_data")).toContain("domain");
  });

  it.each([
    'column "rdp_user" does not exist',
    "Unknown column 'rdp_user' in 'field list'",
  ])("takes a missing column for gone: %s", async (said) => {
    const all = (h.db as { all: (query: unknown) => unknown }).all.bind(h.db);
    (h.db as { all: unknown }).all = (query: unknown) => {
      try {
        return all(query);
      } catch {
        throw new Error("Failed query", { cause: new Error(said) });
      }
    };
    await dropMovedColumns();
    expect(columns("ssh_data")).toEqual(["id", "user_id", "name"]);
  });

  it("drops a lone domain column, which no move reads", async () => {
    await dropMovedColumns();
    expect(columns("ssh_data")).toEqual(["id", "user_id", "name"]);
  });

  it("keeps a TOTP secret until its owner's key opens", async () => {
    addOldColumns();
    sqlite.exec(
      "UPDATE users SET totp_enabled = 1, totp_secret = 'JBSWY3DP' WHERE id = 'b'",
    );
    await runTotpMigration();
    await dropMovedColumns();
    expect(columns("users")).toContain("totp_secret");
    expect(
      sqlite
        .prepare("SELECT totp_secret FROM users WHERE id = 'b'")
        .pluck()
        .get(),
    ).toBe("JBSWY3DP");

    h.keys.set("b", crypto.randomBytes(32));
    await runTotpMigration("b");
    await dropMovedColumns();
    expect(columns("users")).toEqual(["id", "username"]);
    expect(
      sqlite.prepare("SELECT secret FROM p_totp_enrollments").pluck().get(),
    ).toBe("JBSWY3DP");
  });

  it("keeps the TOTP columns while a user has no factor row", async () => {
    addOldColumns();
    sqlite.exec("UPDATE users SET totp_enabled = 1 WHERE id = 'a'");
    await dropMovedColumns();
    expect(columns("users")).toContain("totp_enabled");
  });
});
