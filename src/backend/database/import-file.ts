import fs from "node:fs";
import Database from "better-sqlite3";

const MAX_TABLES = 2000;
const MAX_COLUMNS = 200;
const MAX_ROWS = 1_000_000;

/** The file is a database, but not one Termix writes. */
class ImportFileError extends Error {}

const refuse = (reason: string): never => {
  throw new ImportFileError(`This is not a Termix export: ${reason}`);
};

/**
 * Opens an uploaded export for reading. The file comes from a user and is read
 * on the main thread, so only plain tables of a sane size are let through:
 * a view or a computed column is code that runs when it is read.
 */
export function openImportFile(file: string): Database.Database {
  // An empty file is a valid empty database to SQLite, so look at the start.
  const header = Buffer.alloc(15);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, header, 0, header.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (header.toString("latin1") !== "SQLite format 3") {
    refuse("it is not a SQLite database");
  }
  const db = new Database(file, { readonly: true });
  try {
    db.pragma("trusted_schema = OFF");
    const tables = db
      .prepare(
        "SELECT name, type, ncol FROM pragma_table_list WHERE schema = 'main'",
      )
      .all() as Array<{ name: string; type: string; ncol: number }>;
    if (tables.length > MAX_TABLES) refuse("it has too many tables");
    const columns = db.prepare(
      "SELECT 1 FROM pragma_table_xinfo(?) WHERE hidden <> 0 LIMIT 1",
    );
    for (const { name, type, ncol } of tables) {
      if (type !== "table") refuse(`${name} is not a table`);
      if (ncol > MAX_COLUMNS) refuse(`${name} has too many columns`);
      if (columns.get(name)) refuse(`${name} has computed columns`);
    }
    // Pages of a broken file can point at each other and never end.
    db.pragma("ignore_check_constraints = ON");
    if (db.pragma("quick_check(1)", { simple: true }) !== "ok") {
      refuse("the file is damaged");
    }
    for (const { name } of tables) {
      const { rows } = db
        .prepare(`SELECT count(*) AS rows FROM "${name.replaceAll('"', '""')}"`)
        .get() as { rows: number };
      if (rows > MAX_ROWS) refuse(`${name} has too many rows`);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
