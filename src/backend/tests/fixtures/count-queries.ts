import type Database from "better-sqlite3";

/** How many statements a call runs, and what it gave. */
export async function countQueries<T>(
  database: Database.Database,
  run: () => Promise<T>,
): Promise<{ result: T; queries: number }> {
  const prepare = database.prepare;
  let queries = 0;
  database.prepare = function (this: Database.Database, sql: string) {
    queries++;
    return prepare.call(this, sql);
  } as typeof prepare;
  try {
    return { result: await run(), queries };
  } finally {
    database.prepare = prepare;
  }
}
