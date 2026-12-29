import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { oldDatabase, oldEncryptionKey } from "../fixtures/old-database.js";

/**
 * The SSH port repair on a real 26.10.0 database file, run by the core boot: the
 * repair is saved, survives a reopen, and a second boot has nothing left to
 * write.
 */

let dataDir: string;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-ssh-port-"));
  vi.resetModules();
  vi.stubEnv("DATA_DIR", dataDir);
  vi.stubEnv("DB_FILE_ENCRYPTION", "false");
  vi.stubEnv("ALLOW_EMPTY_DATA_DIR", "true");
  vi.stubEnv("ENCRYPTION_KEY", oldEncryptionKey("26.10.0"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function boot() {
  vi.resetModules();
  const db = await import("../../database/db/index.js");
  const { getSqlite } = await import("../../database/db/connection.js");
  await db.initializeDatabase();
  // The core boot itself, so the repair has to be registered there.
  const { runCoreBootMigrations } = await import("../../boot.js");
  return { getSqlite, repair: runCoreBootMigrations };
}

it("repairs rows once, across reopened boots", async () => {
  const seed = new Database(oldDatabase("26.10.0"));
  const owner = seed.prepare("SELECT user_id FROM ssh_data").pluck().get();
  seed.exec("PRAGMA foreign_keys = ON; DELETE FROM ssh_data");
  // The last one was already classified as inheriting the default.
  const add = seed.prepare(
    `INSERT INTO ssh_data (id, user_id, ip, port, ssh_port, username, auth_type, connection_type, default_overrides)
     VALUES (?, ?, '192.0.2.1', ?, ?, 'root', 'password', ?, ?)`,
  );
  add.run(1, owner, 2222, 22, "ssh", null);
  add.run(2, owner, 3389, 22, "rdp", null);
  add.run(3, owner, 2223, 2223, "ssh", null);
  add.run(4, owner, 2224, 22, "ssh", '{"core":[]}');
  fs.writeFileSync(path.join(dataDir, "db.sqlite"), seed.serialize());
  seed.close();

  const first = await boot();
  await first.repair();

  const read = (boot: typeof first) =>
    boot
      .getSqlite()
      .prepare(
        "SELECT id, port, ssh_port, default_overrides, updated_at FROM ssh_data ORDER BY id",
      )
      .all() as Array<Record<string, unknown>>;

  const second = await boot();
  const reopened = read(second);
  expect(reopened.map(({ updated_at: _updatedAt, ...row }) => row)).toEqual([
    { id: 1, port: 2222, ssh_port: 2222, default_overrides: null },
    { id: 2, port: 3389, ssh_port: 22, default_overrides: null },
    { id: 3, port: 2223, ssh_port: 2223, default_overrides: null },
    {
      id: 4,
      port: 2224,
      ssh_port: 2224,
      default_overrides: '{"core":["sshPort"]}',
    },
  ]);

  await second.repair();
  expect(read(second)).toEqual(reopened);
});
