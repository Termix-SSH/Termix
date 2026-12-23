/**
 * One dedicated Postgres or MySQL connection out of the pool, with the few
 * calls a backup needs the same way on both. Closing it drops the connection,
 * since a backup changes session settings the app must never inherit.
 */

import type { ColumnKind, RowValue } from "./rows.js";

export type RemoteDialect = "postgres" | "mysql";

export interface RemoteSession {
  dialect: RemoteDialect;
  /** Runs one statement. Rows have lower case names. */
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<T[]>;
  /** Streams rows of the given columns, read as their kinds. */
  stream(
    text: string,
    columns: Array<{ name: string; kind: ColumnKind }>,
  ): AsyncGenerator<RowValue[]>;
  close(): void;
}

const FETCH_ROWS = 200;

/** Turns the text a server sends into the value the column's kind means. */
function fromText(
  value: string | Buffer | null,
  kind: ColumnKind,
  dialect: RemoteDialect,
): RowValue {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value)) return value;
  switch (kind) {
    case "boolean":
      return value === "t" || value === "1" || value === "true";
    case "integer":
      return BigInt(value);
    case "real": {
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    }
    case "bytes":
      return dialect === "postgres"
        ? Buffer.from(value.slice(2), "hex")
        : Buffer.from(value);
    default:
      return value;
  }
}

interface PgClient {
  query(config: unknown): Promise<{ rows: unknown[] }>;
  release(destroy?: boolean): void;
}

const asText = { getTypeParser: () => (value: string) => value };

export async function openPostgresSession(db: unknown): Promise<RemoteSession> {
  const pool = (db as { $client: { connect(): Promise<PgClient> } }).$client;
  const client = await pool.connect();
  let cursors = 0;
  let open = true;
  // Naming the values, even none, makes Postgres refuse a second statement.
  const run = async (config: Record<string, unknown>) =>
    (await client.query({ queryMode: "extended", ...config })).rows;
  return {
    dialect: "postgres",
    query: async <T>(text: string, values: unknown[] = []) =>
      (await run({ text, values })) as T[],
    async *stream(text, columns) {
      const name = `termix_backup_${++cursors}`;
      await run({ text: `DECLARE ${name} NO SCROLL CURSOR FOR ${text}` });
      for (;;) {
        const rows = (await run({
          text: `FETCH ${FETCH_ROWS} FROM ${name}`,
          rowMode: "array",
          types: asText,
        })) as Array<Array<string | null>>;
        for (const row of rows) {
          yield row.map((value, i) =>
            fromText(value, columns[i].kind, "postgres"),
          );
        }
        if (rows.length < FETCH_ROWS) break;
      }
      await run({ text: `CLOSE ${name}` });
    },
    close: () => {
      if (open) client.release(true);
      open = false;
    },
  };
}

interface MysqlField {
  name: string;
  string(): string | null;
  buffer(): Buffer | null;
}
interface MysqlConnection {
  query(
    options: unknown,
    callback?: (error: Error | null, rows: unknown) => void,
  ): { stream(options?: object): AsyncIterable<unknown[]> };
  destroy(): void;
}

export async function openMysqlSession(db: unknown): Promise<RemoteSession> {
  const pool = (
    db as {
      $client: {
        getConnection(
          callback: (error: Error | null, connection: MysqlConnection) => void,
        ): void;
      };
    }
  ).$client;
  const connection = await new Promise<MysqlConnection>((resolve, reject) =>
    pool.getConnection((error, opened) =>
      error ? reject(error) : resolve(opened),
    ),
  );
  return {
    dialect: "mysql",
    query: <T>(text: string, values: unknown[] = []) =>
      new Promise<T[]>((resolve, reject) =>
        connection.query({ sql: text, values }, (error, rows) => {
          if (error) return reject(error);
          if (!Array.isArray(rows)) return resolve([]);
          resolve(
            rows.map((row: Record<string, unknown>) =>
              Object.fromEntries(
                Object.entries(row).map(([key, value]) => [
                  key.toLowerCase(),
                  value,
                ]),
              ),
            ) as T[],
          );
        }),
      ),
    async *stream(text, columns) {
      const bytes = new Set(
        columns.filter(({ kind }) => kind === "bytes").map(({ name }) => name),
      );
      const rows = connection
        .query({
          sql: text,
          rowsAsArray: true,
          typeCast: (field: MysqlField) =>
            bytes.has(field.name) ? field.buffer() : field.string(),
        })
        .stream({ highWaterMark: FETCH_ROWS });
      for await (const row of rows) {
        yield row.map((value, i) =>
          fromText(value as string | Buffer | null, columns[i].kind, "mysql"),
        );
      }
    },
    close: () => connection.destroy(),
  };
}

export function openRemoteSession(
  dialect: RemoteDialect,
  db: unknown,
): Promise<RemoteSession> {
  return dialect === "postgres"
    ? openPostgresSession(db)
    : openMysqlSession(db);
}

/** "mysql" and "mariadb" do not take each other's statements. */
export async function remoteFlavor(session: RemoteSession): Promise<string> {
  if (session.dialect === "postgres") return "postgres";
  const [{ v }] = await session.query<{ v: string }>("SELECT VERSION() AS v");
  return /mariadb/i.test(v) ? "mariadb" : "mysql";
}
