import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { oldDatabase } from "../../fixtures/old-database.js";

// ssh_data.vault_profile_id points at vault_profiles. The vault plugin renames
// that table to p_vault_profiles, which SQLite follows into ssh_data's foreign
// key, so uninstalling the plugin used to leave every host write failing with
// "no such table: main.p_vault_profiles".
describe("ssh_data and the vault plugin's tables", () => {
  let dataDir: string;
  let owner: string;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-vault-fk-"));
    vi.resetModules();
    vi.stubEnv("DATA_DIR", dataDir);
    vi.stubEnv("DB_FILE_ENCRYPTION", "false");
    vi.stubEnv("ALLOW_EMPTY_DATA_DIR", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  // A database that came from 2.9 through 26.10.0 still has the column.
  function seed(afterAdoption: string): void {
    const seed = new Database(oldDatabase("26.10.0"));
    seed.exec(`
      ALTER TABLE ssh_data ADD COLUMN vault_profile_id INTEGER
        REFERENCES p_vault_profiles (id) ON DELETE SET NULL;
      PRAGMA foreign_keys = OFF;
      ${afterAdoption}
    `);
    owner = seed.prepare("SELECT user_id FROM ssh_data").pluck().get() as string;
    fs.writeFileSync(path.join(dataDir, "db.sqlite"), seed.serialize());
    seed.close();
  }

  async function boot() {
    const db = await import("../../../database/db/index.js");
    const { getSqlite } = await import("../../../database/db/connection.js");
    await db.initializeDatabase();
    return getSqlite();
  }

  function writeHosts(sqlite: Database.Database): void {
    sqlite
      .prepare(
        "INSERT INTO ssh_data (user_id, ip, port, username, auth_type) VALUES (?, '192.0.2.2', 22, 'root', 'password')",
      )
      .run(owner);
    sqlite.prepare("DELETE FROM ssh_data WHERE id = 1").run();
  }

  it("repairs a database the plugin was already uninstalled from", async () => {
    seed("DROP TABLE p_vault_tokens; DROP TABLE p_vault_profiles;");
    const sqlite = await boot();

    expect(() => writeHosts(sqlite)).not.toThrow();
  });

  it("leaves nothing in ssh_data pointing at the plugin", async () => {
    seed("");
    const sqlite = await boot();

    expect(
      sqlite.prepare("PRAGMA foreign_key_list(ssh_data)").all(),
    ).not.toContainEqual(expect.objectContaining({ table: "p_vault_profiles" }));
    sqlite.exec("DROP TABLE p_vault_tokens; DROP TABLE p_vault_profiles;");
    expect(() => writeHosts(sqlite)).not.toThrow();
  });
});
