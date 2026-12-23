/**
 * Moves the database of a server that is stopped to another type of database.
 * The keys, plugins and files stay in the data folder, so every id and every
 * sealed value goes over as it is. The old database is only read.
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { SystemCrypto } from "../crypto/system-crypto.js";
import type { DatabaseDialect } from "../database/db/dialect.js";
import type { PortableDatabase } from "../database/repositories/database-context.js";
import { LAST_VERSION_KEY } from "../upgrade/before-upgrade.js";
import { RowsHash } from "./compare-rows.js";
import { MOVE_DIR } from "./files.js";
import { BackupProblem } from "./problem.js";
import { openRemoteReader, readSqliteFile } from "./read-database.js";
import {
  openRemoteSession,
  type RemoteDialect,
  type RemoteSession,
} from "./remote-session.js";
import type { RowValue } from "./rows.js";
import { makeRemoteTables, makeSqliteTables } from "./schema-now.js";
import {
  isEncryptedFile,
  lockRemote,
  lockSqlite,
  sqliteFile,
} from "./source-lock.js";
import type { BackupTable, DatabaseReader } from "./tables.js";
import {
  dropTermixTables,
  listTermixTables,
  NOT_TRANSLATED,
  openRemoteWriter,
  openSqliteWriter,
  type Column,
  type DatabaseWriter,
  type LeftOut,
  type WriterOptions,
} from "./write-database.js";

export interface DatabaseEnd {
  dialect: DatabaseDialect;
  /** The connection to Postgres or MySQL. */
  db?: unknown;
}

export interface MoveOptions {
  dataDir: string;
  version: string;
  from: DatabaseEnd;
  to: DatabaseEnd;
  /** Go on without the tables of plugins that are not installed any more. */
  skipRemovedPlugins?: boolean;
  onProgress?: (step: "copying" | "comparing", percent: number) => void;
}

export interface MovedTable {
  name: string;
  rows: number;
  hash: string;
}

export interface MoveResult {
  tables: MovedTable[];
  /** Leftovers of old versions that this version has no place for. */
  leftOut: LeftOut[];
  /** Values the new database could not hold as they were. */
  changed: LeftOut[];
  /** Tables with rows whose parent was gone already. They came along. */
  orphans: string[];
}

interface Target {
  tables: Set<string>;
  writer(options: WriterOptions): Promise<DatabaseWriter>;
  /** Reads what was written. */
  read(): Promise<DatabaseReader>;
  /** Puts it where the server looks for it. */
  keep(): Promise<void>;
  drop(): Promise<void>;
  close(): void;
}

const failed = (message: string, cause?: unknown) =>
  new BackupProblem("failed", message, { cause });

async function sqliteTarget(dataDir: string): Promise<Target> {
  const found = fs
    .readdirSync(dataDir)
    .filter((name) => /^db\.sqlite(\.pages|\.encrypted)?(-wal)?$/.test(name));
  if (found.length > 0) {
    throw new BackupProblem(
      "notEmpty",
      `The data folder already has an SQLite database (${found.join(", ")}). Move ${found.length === 1 ? "it" : "them"} to another folder first`,
    );
  }
  const dir = path.join(dataDir, MOVE_DIR);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { mode: 0o700 });
  const file = path.join(dir, "db");
  const drop = async () => fs.rmSync(dir, { recursive: true, force: true });
  const key = isEncryptedFile()
    ? await SystemCrypto.getInstance().getDatabaseKey()
    : null;
  const db = new Database(file);
  try {
    if (key) db.key(key);
    // Nothing else reads this file yet, and a cut off move starts over.
    db.pragma("journal_mode = MEMORY");
    db.pragma("synchronous = OFF");
    db.pragma("foreign_keys = OFF");
    const steps = await makeSqliteTables(db, path.join(dataDir, "plugins"));
    const names = readSqliteFile(db, () => {}).tables.map(({ name }) => name);
    return {
      tables: new Set(names),
      writer: async (options) =>
        openSqliteWriter(db, "asThisVersion", steps, options),
      read: async () => readSqliteFile(db, () => {}),
      keep: async () => {
        if (db.pragma("quick_check", { simple: true }) !== "ok") {
          throw failed("The new database is not whole");
        }
        db.close();
        fs.chmodSync(file, 0o600);
        const handle = fs.openSync(file, "r+");
        fs.fsyncSync(handle);
        fs.closeSync(handle);
        fs.renameSync(file, sqliteFile(dataDir));
        await drop();
      },
      drop: async () => {
        db.close();
        await drop();
      },
      close: () => void db.close(),
    };
  } catch (error) {
    db.close();
    await drop();
    throw error;
  }
}

const atLeast = (version: string, wanted: number[]) => {
  const parts = (/\d+(\.\d+)*/.exec(version)?.[0] ?? "0")
    .split(".")
    .map(Number);
  for (const [i, part] of wanted.entries()) {
    if ((parts[i] ?? 0) !== part) return (parts[i] ?? 0) > part;
  }
  return true;
};

/** Old versions, a wrong character set and missing rights, before any write. */
async function assertUsable(session: RemoteSession): Promise<void> {
  if (session.dialect === "postgres") {
    const [info] = await session.query<{
      version: string;
      encoding: string;
      schema: string | null;
      tables: boolean | null;
      schemas: boolean;
    }>(
      `SELECT current_setting('server_version') AS version,
              current_setting('server_encoding') AS encoding,
              current_schema() AS schema,
              has_schema_privilege(current_schema(), 'CREATE') AS tables,
              has_database_privilege(current_database(), 'CREATE') AS schemas`,
    );
    if (!atLeast(info.version, [12])) {
      throw failed(`This is Postgres ${info.version}. Use 12 or newer`);
    }
    if (info.encoding !== "UTF8") {
      throw failed(
        `The database stores text as ${info.encoding}. Make one with ENCODING 'UTF8'`,
      );
    }
    if (!info.schema || !info.tables || !info.schemas) {
      throw failed(
        "The database user may not make tables there. Make it the owner of the database: ALTER DATABASE <name> OWNER TO <user>",
      );
    }
    return;
  }
  const [info] = await session.query<{ version: string; charset: string }>(
    "SELECT VERSION() AS version, @@character_set_database AS charset",
  );
  const maria = /mariadb/i.test(info.version);
  // MariaDB can put "5.5.5-" in front for old clients.
  const version = info.version.replace(/^5\.5\.5-/, "");
  if (!atLeast(version, maria ? [10, 5, 2] : [8, 0, 13])) {
    throw failed(
      `This is ${maria ? "MariaDB" : "MySQL"} ${version}. Use ${maria ? "10.5.2" : "8.0.13"} or newer`,
    );
  }
  if (info.charset !== "utf8mb4") {
    throw failed(
      `The database stores text as ${info.charset}. Run ALTER DATABASE <name> CHARACTER SET utf8mb4 COLLATE utf8mb4_bin first`,
    );
  }
}

async function remoteTarget(
  dialect: RemoteDialect,
  db: unknown,
  dataDir: string,
): Promise<Target> {
  const session = await openRemoteSession(dialect, db);
  let ours = false;
  try {
    await assertUsable(session);
    const found = await listTermixTables(session);
    if (found.length > 0) {
      throw new BackupProblem(
        "notEmpty",
        `The new database already has ${found.length} Termix table(s), like ${found[0]}. A server uses it, or an earlier move was cut off. Make an empty database and use that`,
      );
    }
    ours = true;
    const steps = await makeRemoteTables(
      session,
      db as PortableDatabase,
      path.join(dataDir, "plugins"),
    );
    return {
      tables: new Set(await listTermixTables(session)),
      writer: (options) =>
        openRemoteWriter(session, "asThisVersion", steps, options),
      read: () => openRemoteReader(dialect, db),
      keep: async () => {},
      drop: () => dropTermixTables(session),
      close: () => session.close(),
    };
  } catch (error) {
    if (ours) await dropTermixTables(session).catch(() => {});
    session.close();
    throw error;
  }
}

async function assertThisVersion(
  source: DatabaseReader,
  version: string,
): Promise<void> {
  const table = source.tables.find(({ name }) => name === "settings");
  let last: RowValue = null;
  if (table) {
    const at = (name: string) =>
      table.columns.findIndex((column) => column.name === name);
    const [key, value] = [at("key"), at("value")];
    for await (const row of source.rows(table)) {
      if (row[key] === LAST_VERSION_KEY) last = row[value];
    }
  }
  if (last !== version) {
    throw failed(
      `The database was last used by ${last ? `Termix ${String(last)}` : "another version"} and this is ${version}. Start this version on it once, stop it and try again`,
    );
  }
}

/** The driver's words for the few errors someone can do something about. */
function explain(error: unknown, table: string): unknown {
  const { code, message } = error as { code?: string; message?: string };
  if (code === "ER_DUP_ENTRY") {
    const value = /entry '(.*)' for key/.exec(message ?? "")?.[1];
    return failed(
      `MySQL sees two values in ${table} as the same${value ? ` ("${value}")` : ""}, since it does not tell capitals and accents apart. Run ALTER DATABASE <name> CHARACTER SET utf8mb4 COLLATE utf8mb4_bin on the new database and try again`,
      error,
    );
  }
  if (code === "ER_NET_PACKET_TOO_LARGE") {
    return failed(
      `A row in ${table} is too big for this MySQL server. Raise max_allowed_packet and try again`,
      error,
    );
  }
  return error;
}

/** Returns with the new database complete and compared, or with it empty again. */
export async function moveDatabase(options: MoveOptions): Promise<MoveResult> {
  const { dataDir, from, to } = options;
  if (from.dialect === "sqlite" && to.dialect === "sqlite") {
    throw failed("Termix uses SQLite already");
  }
  const source =
    from.dialect === "sqlite"
      ? await lockSqlite(dataDir)
      : await lockRemote(from.dialect, from.db);
  let target: Target | null = null;
  let writer: DatabaseWriter | null = null;
  let kept = false;
  try {
    await assertThisVersion(source, options.version);
    target =
      to.dialect === "sqlite"
        ? await sqliteTarget(dataDir)
        : await remoteTarget(to.dialect, to.db, dataDir);

    const written = new Map<string, { columns: Column[]; hash: RowsHash }>();
    const changed = new Map<string, LeftOut>();
    const orphans = new Set<string>();
    writer = await target.writer({
      keepSessions: true,
      onRow: (table, columns, row) => {
        let entry = written.get(table);
        if (!entry) {
          written.set(table, (entry = { columns, hash: new RowsHash() }));
        }
        entry.hash.add(columns, row);
      },
      onChanged: (table, column) => {
        const id = `${table}.${column}`;
        const entry = changed.get(id) ?? { table, column, rows: 0 };
        entry.rows++;
        changed.set(id, entry);
      },
      onOrphans: (table) => orphans.add(table),
    });

    // What has no place comes first, so a refusal does not take long.
    const has = (table: BackupTable) => Number(target!.tables.has(table.name));
    const tables = [...source.tables].sort((a, b) => has(a) - has(b));
    const counts = new Map<string, number>();
    for (const [i, table] of tables.entries()) {
      options.onProgress?.("copying", Math.floor((i / tables.length) * 100));
      let rows: number;
      try {
        rows = await writer.write(table, source.rows(table));
      } catch (error) {
        throw explain(error, table.name);
      }
      if (target.tables.has(table.name)) counts.set(table.name, rows);
      else if (rows > 0 && table.name.startsWith("p_")) {
        if (!options.skipRemovedPlugins) {
          throw failed(
            `${table.name} has ${rows} row(s) from a plugin that is not installed any more. Install it again, or add --skip-removed-plugins to go on without them`,
          );
        }
      }
    }
    const leftOut = await writer.finish();

    const moved: MovedTable[] = [];
    const check = await target.read();
    try {
      const names = [...counts.keys()].filter(
        (name) => !NOT_TRANSLATED.has(name),
      );
      for (const [i, name] of names.entries()) {
        options.onProgress?.("comparing", Math.floor((i / names.length) * 100));
        const table = check.tables.find((entry) => entry.name === name);
        const { columns, hash } = written.get(name) ?? {
          columns: table?.columns ?? [],
          hash: new RowsHash(),
        };
        const again = new RowsHash();
        if (table) {
          const same = { ...table, columns: columns as BackupTable["columns"] };
          for await (const row of check.rows(same)) again.add(columns, row);
        }
        if (
          !table ||
          hash.rows !== counts.get(name) ||
          again.rows !== hash.rows ||
          again.hash !== hash.hash
        ) {
          throw failed(
            `${name} is not the same in the new database (${hash.rows} rows sent, ${again.rows} found)`,
          );
        }
        moved.push({ name, rows: again.rows, hash: again.hash });
      }
    } finally {
      await check.close();
    }
    await target.keep();
    kept = true;
    return {
      tables: moved.sort((a, b) => a.name.localeCompare(b.name)),
      leftOut,
      changed: [...changed.values()],
      orphans: [...orphans].sort(),
    };
  } catch (error) {
    await writer?.abort().catch(() => {});
    if (!kept) await target?.drop().catch(() => {});
    throw error;
  } finally {
    await source.close();
    target?.close();
  }
}
