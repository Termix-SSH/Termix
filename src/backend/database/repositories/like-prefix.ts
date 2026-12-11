import { sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

// `!` is the escape character because it needs no quoting in a string literal
// on SQLite, Postgres or MySQL (a backslash is itself an escape in MySQL).
const LIKE_ESCAPE = "!";

/** Escapes LIKE wildcards so `value` only ever matches itself. */
export function escapeLike(value: string): string {
  return value.replace(/[!%_]/g, (ch) => `${LIKE_ESCAPE}${ch}`);
}

/** `col LIKE '<prefix>%'` where `prefix` is matched literally. */
export function likePrefix(col: SQLiteColumn, prefix: string): SQL {
  return sql`${col} LIKE ${`${escapeLike(prefix)}%`} ESCAPE '!'`;
}
