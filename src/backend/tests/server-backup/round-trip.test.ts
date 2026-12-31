import fs from "node:fs";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import * as schema from "../../database/db/schema.js";
import { listDataFiles } from "../../server-backup/files.js";
import { openRemoteReader } from "../../server-backup/read-database.js";
import {
  restoreBackup,
  type RestoreOptions,
} from "../../server-backup/restore.js";
import {
  applyRestore,
  finishRestore,
  restoreWaits,
} from "../../server-backup/swap.js";
import {
  dropTermixTables,
  type LeftOut,
} from "../../server-backup/write-database.js";
import {
  backUp,
  closeRemote,
  fillRemote,
  fillSqlite,
  makeServer,
  openSqlite,
  PASSPHRASE,
  readRemote,
  readSqlite,
  remoteDb,
  remoteDialect,
  STRANGE,
  runAs,
  VERSION,
  withSession,
  writeFiles,
  type Content,
  type TestServer,
} from "./support.js";

let from: TestServer;
let to: TestServer;

beforeEach(() => {
  from = makeServer();
  to = makeServer();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const { dir } of [from, to]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
afterAll(closeRemote);

function restore(file: string, options: Partial<RestoreOptions> = {}) {
  runAs(to);
  return restoreBackup({
    dataDir: to.dir,
    file,
    passphrase: PASSPHRASE,
    version: VERSION,
    desktop: false,
    dialect: "sqlite",
    inUse: async () => false,
    by: "test",
    ...options,
  });
}

async function filesOf(server: TestServer) {
  const files: Record<string, string> = {};
  for await (const { path: name, full, mode } of listDataFiles(server.dir)) {
    const executable = mode & 0o100 ? "x" : "-";
    files[name] = executable + fs.readFileSync(full).toString("base64");
  }
  return files;
}

const coreTables = new Map(
  Object.values(schema)
    .filter((value) => is(value, Table))
    .map((table) => [
      getTableName(table as Table),
      Object.values(getTableColumns(table as Table)).map(({ name }) => name),
    ]),
);
const columnsNow = (table: string) => coreTables.get(table) ?? [];
const retired = (table: string) =>
  !coreTables.has(table) && !table.startsWith("p_");

/** What a restore changes on purpose. */
function expected(content: Content): Content {
  return { ...content, sessions: [], frame_registrations: [] };
}

/**
 * From one type of database into another. Only leftovers of old versions may
 * have no place: tables no feature has any more, and columns nothing reads.
 */
function assertMoved(before: Content, after: Content, leftOut: LeftOut[]) {
  const lost = leftOut.filter(({ column }) => !column).map((l) => l.table);
  for (const name of lost) expect(retired(name), name).toBe(true);
  for (const { table, column } of leftOut) {
    if (column) expect(columnsNow(table), table).not.toContain(column);
  }
  let compared = 0;
  for (const [name, rows] of Object.entries(expected(before))) {
    if (/_migrations$/.test(name) || lost.includes(name)) continue;
    expect(after[name], name).toHaveLength(rows.length);
    rows.forEach((row, i) => {
      const both = Object.keys(row).filter((key) => key in after[name][i]);
      const only = (from: Record<string, unknown>) =>
        Object.fromEntries(both.map((key) => [key, from[key]]));
      expect(only(after[name][i]), name).toEqual(only(row));
      compared++;
    });
  }
  expect(compared).toBeGreaterThan(60);
}

describe("a backup of a whole server", () => {
  it("restores every table and file on an empty server", async () => {
    await fillSqlite(from);
    writeFiles(from);
    const file = await backUp(from);
    const seen: string[] = [];
    const result = await restore(file, {
      onProgress: (step) => seen.push(step),
    });
    expect(result).toMatchObject({ users: 1, hosts: 1, leftOut: [] });
    expect([...new Set(seen)]).toEqual(["checking", "restoring"]);

    // Nothing is in place before the restart.
    expect(fs.existsSync(path.join(to.dir, "ssl"))).toBe(false);
    expect(applyRestore(to.dir, { countTry: true })).toBe("swapped");
    expect(await readSqlite(to)).toEqual(expected(await readSqlite(from)));
    expect(await filesOf(to)).toEqual(await filesOf(from));
    expect((await readSqlite(to)).settings).toContainEqual(
      expect.objectContaining({ value: STRANGE }),
    );

    // The key that opens the passwords came along, this server's own stayed.
    const env = fs.readFileSync(path.join(to.dir, ".env"), "utf8");
    expect(env).toContain(
      `ENCRYPTION_KEY=${from.encryptionKey.toString("hex")}`,
    );
    expect(env).toContain(`DATABASE_KEY=${to.databaseKey.toString("hex")}`);
    expect(env).toContain(`JWT_SECRET=own-${path.basename(to.dir)}`);
    expect(env).not.toContain(path.basename(from.dir));

    expect(finishRestore(to.dir)).toMatchObject({ users: 1, by: "test" });
    expect(restoreWaits(to.dir)).toBe(false);
    expect(fs.existsSync(path.join(to.dir, ".restore"))).toBe(false);
    expect(finishRestore(to.dir)).toBeNull();
  }, 60_000);

  it("keeps numbering, indexes and foreign keys", async () => {
    await fillSqlite(from);
    const source = openSqlite(from);
    source
      .prepare("UPDATE sqlite_sequence SET seq = 900 WHERE name = 'ssh_data'")
      .run();
    const objects =
      "SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name";
    const before = source.prepare(objects).all();
    source.close();
    await restore(await backUp(from));
    applyRestore(to.dir, { countTry: true });
    const db = openSqlite(to);
    expect(db.prepare(objects).all()).toEqual(before);
    expect(
      db
        .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'ssh_data'")
        .pluck()
        .get(),
    ).toBe(900);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    db.close();
  }, 60_000);

  it("leaves recordings out unless asked", async () => {
    await fillSqlite(from);
    writeFiles(from);
    await restore(await backUp(from, { recordings: false }));
    const names = fs.readdirSync(path.join(to.dir, ".restore/new"), {
      recursive: true,
    });
    expect(names.filter((name) => /\.(cast|guac)$/.test(String(name)))).toEqual(
      [],
    );
    expect(names.some((name) => String(name).endsWith("big.bin"))).toBe(true);
    expect(
      names.some((name) => /half\.zip|older\.tmx|owners/.test(String(name))),
    ).toBe(false);
  }, 60_000);

  it("names what it could not take along", async () => {
    await fillSqlite(from);
    fs.symlinkSync("/etc", path.join(from.dir, "elsewhere"));
    const { checkBackup, backupKey } =
      await import("../../server-backup/open-backup.js");
    const file = await backUp(from);
    const { manifest } = await checkBackup(
      file,
      await backupKey(file, PASSPHRASE),
    );
    expect(manifest.skipped).toEqual(["elsewhere"]);
  }, 60_000);
});

describe.skipIf(!remoteDialect)(`a backup on ${remoteDialect}`, () => {
  const emptied = () => withSession(dropTermixTables);
  const openReader = async () =>
    openRemoteReader(remoteDialect!, await remoteDb());
  const remote = async () => ({
    dialect: remoteDialect!,
    db: await remoteDb(),
  });

  it("restores on the same type of database", async () => {
    await fillRemote();
    writeFiles(from);
    const before = await readRemote();
    const reader = await openReader();
    const tables = reader.tables;
    await reader.close();
    const file = await backUp(from, { openReader });
    await emptied();
    expect(await readRemote()).toEqual({});
    await restore(file, await remote());
    expect(await readRemote()).toEqual(expected(before));
    applyRestore(to.dir, { countTry: true });
    expect(await filesOf(to)).toEqual(await filesOf(from));

    // The same tables again, with their keys and numbering.
    const again = await openReader();
    await again.close();
    const plain = (list: typeof tables) =>
      list
        .filter(
          ({ name }) => !["sessions", "frame_registrations"].includes(name),
        )
        .map((table) => ({
          ...table,
          create: table.create.replace(/ AUTO_INCREMENT=\d+/, ""),
          after: [...table.after].sort(),
        }));
    expect(plain(again.tables)).toEqual(plain(tables));
  }, 120_000);

  it("takes a backup from SQLite", async () => {
    await fillSqlite(from);
    const before = await readSqlite(from);
    await emptied();
    const { leftOut } = await restore(await backUp(from), await remote());
    assertMoved(before, await readRemote(), leftOut);
  }, 120_000);

  it("takes rows without a parent, also from its own backup", async () => {
    await fillSqlite(from);
    const db = openSqlite(from);
    db.pragma("foreign_keys = OFF");
    db.prepare("UPDATE ssh_data SET user_id = 'gone'").run();
    db.close();
    await emptied();
    await restore(await backUp(from), await remote());
    applyRestore(to.dir, { countTry: true });
    finishRestore(to.dir);
    const before = await readRemote();
    expect(before.ssh_data[0].user_id).toBe("gone");
    const again = await backUp(from, { openReader });
    await emptied();
    await restore(again, await remote());
    expect((await readRemote()).ssh_data).toEqual(before.ssh_data);
  }, 120_000);

  it("gives a backup to SQLite", async () => {
    await fillRemote();
    const before = await readRemote();
    const { leftOut } = await restore(await backUp(from, { openReader }));
    applyRestore(to.dir, { countTry: true });
    assertMoved(before, await readSqlite(to), leftOut);
  }, 120_000);

  it("changes nothing when the last check says no", async () => {
    await fillRemote();
    const file = await backUp(from, { openReader });
    const before = await readRemote();
    await expect(
      restore(file, { ...(await remote()), inUse: async () => true }),
    ).rejects.toMatchObject({ code: "notEmpty" });
    expect(await readRemote()).toEqual(before);
  }, 120_000);
});
