/** The plugin's Drizzle client; every statement runs in core. */
import { config, endpoint } from "./process.js";

let drizzleClient: unknown = null;

type Query = (
  sql: string,
  params: unknown[],
  method: string,
) => Promise<{ rows: unknown }>;

const query: Query = (sql, params, method) =>
  endpoint.call("db.query", [sql, params, method]) as Promise<{
    rows: unknown;
  }>;

export async function dbClient(): Promise<unknown> {
  if (drizzleClient) return drizzleClient;
  await endpoint.call("db.client", []);
  if (config.dialect === "postgres") {
    const { drizzle } = await import("drizzle-orm/pg-proxy");
    drizzleClient = drizzle(
      (sql, params, method) => query(sql, params, method) as never,
    );
  } else if (config.dialect === "mysql") {
    const { drizzle } = await import("drizzle-orm/mysql-proxy");
    drizzleClient = drizzle(
      (sql, params, method) => query(sql, params, method) as never,
    );
  } else {
    const { drizzle } = await import("drizzle-orm/sqlite-proxy");
    drizzleClient = drizzle(
      (sql, params, method) => query(sql, params, method) as never,
      async (batch) =>
        (await endpoint.call("db.batch", [
          batch.map((item) => ({
            sql: item.sql,
            params: item.params,
            method: item.method,
          })),
        ])) as never,
    );
  }
  return drizzleClient;
}

/** Runs write queries in one transaction. Each must have toSQL(). */
export async function dbBatch(
  queries: { toSQL(): { sql: string; params: unknown[] } }[],
) {
  const statements = queries.map((q) => {
    const { sql, params } = q.toSQL();
    return { sql, params, method: "run" };
  });
  await endpoint.call("db.batch", [statements]);
}

export async function dbRefs(): Promise<Record<string, unknown>> {
  const names = (await endpoint.call("db.refs", [])) as string[];
  // Core's own schema module: plain table objects, no database handle.
  const schema = (await import("../../../database/db/schema.js")) as Record<
    string,
    unknown
  >;
  const out: Record<string, unknown> = {};
  for (const name of names) out[name] = schema[name];
  return out;
}
