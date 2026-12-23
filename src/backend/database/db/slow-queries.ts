/**
 * Logs database queries slower than DATABASE_SLOW_QUERY_MS (500 by default, 0
 * turns it off) and keeps the slowest shapes for the diagnostics report. A
 * shape is the SQL with every value taken out.
 */
import { performance } from "node:perf_hooks";
import { databaseLogger } from "../../logging/logger.js";
import { provideDiagnosticsSection } from "../../diagnostics/sections.js";
import { metricsOn, observeQuery } from "../../metrics/registry.js";
import type { DatabaseDialect } from "./dialect.js";

export const SLOW_QUERY_ENV = "DATABASE_SLOW_QUERY_MS";
const DEFAULT_MS = 500;
const KEPT = 20;
const MAX_SHAPE = 1000;

interface SlowShape {
  count: number;
  maxMs: number;
  lastAt: string;
}

const slowest = new Map<string, SlowShape>();
let slowCount = 0;

export function slowQueryMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[SLOW_QUERY_ENV]?.trim();
  if (!raw) return DEFAULT_MS;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MS;
}

// MySQL also quotes strings with "" and escapes with a backslash, the others do
// not. Dollar quoting is Postgres only.
const QUOTED: Record<DatabaseDialect, RegExp> = {
  sqlite: /'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g,
  postgres:
    /'(?:[^']|'')*'|\$([A-Za-z_]*)\$[\s\S]*?\$\1\$|--[^\n]*|\/\*[\s\S]*?\*\//g,
  mysql:
    /'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g,
};

export function queryShape(sql: string, dialect: DatabaseDialect): string {
  let shape = sql.replace(QUOTED[dialect], (match) =>
    match.startsWith("-") || match.startsWith("/") ? " " : "?",
  );
  // A quote left over never closed: nothing after it can be trusted.
  const open = shape.search(dialect === "mysql" ? /['"]/ : /'/);
  if (open >= 0) shape = `${shape.slice(0, open)}?`;
  return (
    shape
      // Numbers that stand alone, not the digits of a name or of $1.
      .replace(/(?<![\w$])(?:0x[\da-f]+|\d+(?:\.\d+)?)(?![\w])/gi, "?")
      // Lists and rows of values read the same whatever their length.
      .replace(/(?:\?|\$\d+)(?:\s*,\s*(?:\?|\$\d+))+/g, "?+")
      .replace(/\(\?\+\)(?:\s*,\s*\(\?\+\))+/g, "(?+)")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_SHAPE)
  );
}

export function noteQuery(
  sql: string,
  ms: number,
  dialect: DatabaseDialect,
): void {
  observeQuery(sql, ms / 1000);
  const limit = slowQueryMs();
  if (!limit || ms < limit) return;
  slowCount++;
  const shape = queryShape(sql, dialect);
  const took = Math.round(ms);
  const now = new Date().toISOString();
  const seen = slowest.get(shape);
  if (seen) {
    seen.count++;
    seen.maxMs = Math.max(seen.maxMs, took);
    seen.lastAt = now;
  } else {
    slowest.set(shape, { count: 1, maxMs: took, lastAt: now });
    if (slowest.size > KEPT) {
      let drop = shape;
      for (const [key, value] of slowest) {
        if (value.maxMs < slowest.get(drop)!.maxMs) drop = key;
      }
      slowest.delete(drop);
    }
  }
  databaseLogger.warn(`Slow query (${took} ms): ${shape}`, {
    operation: "slow_query",
  });
}

/** The slowest first. */
export function slowQueries(): Array<SlowShape & { sql: string }> {
  return [...slowest]
    .map(([sql, value]) => ({ sql, ...value }))
    .sort((a, b) => b.maxMs - a.maxMs);
}

export const slowQueryCount = () => slowCount;

export function clearSlowQueriesForTests(): void {
  slowest.clear();
  slowCount = 0;
}

provideDiagnosticsSection("slow-queries", {
  title: "Slow database queries",
  collect: () => ({ overMs: slowQueryMs(), queries: slowQueries() }),
});

type Method = (...args: unknown[]) => unknown;

// Both the slow log and the metrics need every query timed.
const timing = () => slowQueryMs() > 0 || metricsOn();

/**
 * better-sqlite3: times every statement prepared from here on. iterate() is
 * left alone, its time is mostly whatever the caller does between rows.
 */
export function timeSqlite<T extends { prepare: unknown }>(db: T): T {
  if (!timing()) return db;
  const target = db as unknown as Record<string, Method>;
  const prepare = target.prepare.bind(db);
  target.prepare = (...args: unknown[]) => {
    const statement = prepare(...args) as Record<string, Method>;
    const sql = String(args[0]);
    for (const name of ["run", "get", "all"]) {
      const original = statement[name].bind(statement);
      statement[name] = (...values: unknown[]) => {
        const started = performance.now();
        try {
          return original(...values);
        } finally {
          noteQuery(sql, performance.now() - started, "sqlite");
        }
      };
    }
    return statement;
  };
  return db;
}

/** A node-postgres client's query(), with a callback or a promise. */
function timePgClient(client: Record<string, Method>): void {
  const query = client.query;
  if ((query as { __timed?: boolean }).__timed) return;
  const timed = function (this: unknown, ...args: unknown[]) {
    const first = args[0] as
      string | { text?: unknown; submit?: unknown } | undefined;
    const sql = typeof first === "string" ? first : first?.text;
    // A cursor or a stream reports its end its own way.
    if (typeof sql !== "string" || typeof first === "object" && first.submit) {
      return query.apply(this, args);
    }
    const started = performance.now();
    const done = () =>
      noteQuery(sql, performance.now() - started, "postgres");
    const callback = args.at(-1);
    if (typeof callback === "function") {
      args[args.length - 1] = function (this: unknown, ...result: unknown[]) {
        done();
        return (callback as Method).apply(this, result);
      };
      return query.apply(this, args);
    }
    const result = query.apply(this, args);
    (result as Promise<unknown> | undefined)?.then?.(done, done);
    return result;
  };
  (timed as { __timed?: boolean }).__timed = true;
  client.query = timed;
}

/** mysql2: a connection's query() and execute(), which the pool also uses. */
function timeMysqlConnection(connection: Record<string, Method>): void {
  for (const name of ["query", "execute"]) {
    const original = connection[name];
    if (typeof original !== "function") continue;
    if ((original as { __timed?: boolean }).__timed) continue;
    const timed = function (this: unknown, ...args: unknown[]) {
      // Read first: query() writes the values into the text it sends.
      const first = args[0] as string | { sql?: unknown } | undefined;
      const sql = typeof first === "string" ? first : first?.sql;
      const started = performance.now();
      const command = original.apply(this, args) as {
        once?: (event: string, listener: () => void) => void;
      };
      if (typeof sql === "string") {
        command?.once?.("end", () =>
          noteQuery(sql, performance.now() - started, "mysql"),
        );
      }
      return command;
    };
    (timed as { __timed?: boolean }).__timed = true;
    connection[name] = timed;
  }
}

interface EventSource {
  on(event: string, listener: (client: Record<string, Method>) => void): void;
}

export function timePgPool<T extends object>(pool: T): T {
  if (timing()) {
    (pool as unknown as EventSource).on("connect", timePgClient);
  }
  return pool;
}

export function timeMysqlPool<T extends object>(pool: T): T {
  if (timing()) {
    (pool as unknown as EventSource).on("connection", timeMysqlConnection);
  }
  return pool;
}
