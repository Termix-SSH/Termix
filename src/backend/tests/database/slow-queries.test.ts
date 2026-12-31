import { EventEmitter } from "node:events";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.fn();
vi.mock("../../logging/logger.js", () => ({
  databaseLogger: { warn: (...args: unknown[]) => warn(...args) },
  redactData: (value: unknown) => value,
  systemLogger: { warn: vi.fn() },
}));

import {
  clearSlowQueriesForTests,
  noteQuery,
  queryShape,
  slowQueries,
  slowQueryMs,
  timeMysqlPool,
  timePgPool,
  timeSqlite,
} from "../../database/db/slow-queries.js";
import { collectDiagnosticsSections } from "../../diagnostics/sections.js";

/** Every query counts as slow. */
beforeEach(() => {
  process.env.DATABASE_SLOW_QUERY_MS = "0.0001";
  warn.mockReset();
  clearSlowQueriesForTests();
});
afterEach(() => delete process.env.DATABASE_SLOW_QUERY_MS);

describe("query shape", () => {
  it("keeps the SQL and drops every value", () => {
    expect(
      queryShape(
        "SELECT * FROM p_tunnels_rows WHERE name = 'O''Brien' AND id IN (1, 2, 30) -- 'x'",
        "sqlite",
      ),
    ).toBe("SELECT * FROM p_tunnels_rows WHERE name = ? AND id IN (?+)");
    expect(
      queryShape(
        `insert into "users" ("id", "n") values ($1, $2), ($3, $4) /* 7 */`,
        "postgres",
      ),
    ).toBe(`insert into "users" ("id", "n") values (?+)`);
    expect(queryShape("select $tag$hunter2$tag$, 1.5", "postgres")).toBe(
      "select ?+",
    );
    expect(
      queryShape(
        'select `a` from t where b = "se\\"cret" or c = 0x41',
        "mysql",
      ),
    ).toBe("select `a` from t where b = ? or c = ?");
  });

  it("drops everything after a quote that never closes", () => {
    expect(
      queryShape("select 'ok' from t where a = 'broken secret", "sqlite"),
    ).toBe("select ? from t where a = ?");
  });
});

describe("slow queries", () => {
  it("reads the limit and can be turned off", () => {
    expect(slowQueryMs({})).toBe(500);
    expect(slowQueryMs({ DATABASE_SLOW_QUERY_MS: "0" })).toBe(0);
    expect(slowQueryMs({ DATABASE_SLOW_QUERY_MS: "nope" })).toBe(500);
    process.env.DATABASE_SLOW_QUERY_MS = "0";
    noteQuery("select 1", 9999, "sqlite");
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs only what is over the limit", () => {
    process.env.DATABASE_SLOW_QUERY_MS = "500";
    noteQuery("select 1", 499, "sqlite");
    noteQuery("select * from hosts where ip = '10.0.0.1'", 700, "sqlite");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      "Slow query (700 ms): select * from hosts where ip = ?",
    );
  });

  it("keeps the 20 slowest shapes, slowest first", async () => {
    for (let i = 1; i <= 30; i++) noteQuery(`select * from t${i}`, i, "sqlite");
    noteQuery("select * from t30", 1, "sqlite");
    const kept = slowQueries();
    expect(kept).toHaveLength(20);
    expect(kept[0]).toMatchObject({
      sql: "select * from t30",
      maxMs: 30,
      count: 2,
    });
    expect(kept.at(-1)?.sql).toBe("select * from t11");
    const [section] = await collectDiagnosticsSections("slow-queries");
    expect(section.title).toBe("Slow database queries");
  });

  it("times better-sqlite3 statements", () => {
    const db = timeSqlite(new Database(":memory:"));
    db.exec("create table t (a text)");
    db.prepare("insert into t values (?)").run("secret");
    expect(db.prepare("select a from t where a = 'secret'").get()).toEqual({
      a: "secret",
    });
    expect(db.prepare("select a from t").raw().all()).toEqual([["secret"]]);
    expect(() => db.prepare("insert into t values (?)").run()).toThrow();
    const logged = slowQueries().map((query) => query.sql);
    expect(logged).toContain("insert into t values (?)");
    expect(logged).toContain("select a from t where a = ?");
    expect(logged).toContain("select a from t");
    expect(JSON.stringify(logged)).not.toContain("secret");
    db.close();
  });

  it("times a Postgres client with a promise and with a callback", async () => {
    const pool = timePgPool(new EventEmitter());
    const client = {
      query: (_sql: unknown, ...rest: unknown[]) => {
        const callback = rest.at(-1);
        if (typeof callback === "function") return callback(null, "done");
        return Promise.resolve("rows");
      },
    };
    pool.emit("connect", client);
    pool.emit("connect", client);
    await expect(client.query("select 'a'")).resolves.toBe("rows");
    const callback = vi.fn();
    client.query({ text: "select 2" }, [], callback);
    expect(callback).toHaveBeenCalledWith(null, "done");
    await Promise.resolve();
    expect(slowQueries().map((query) => query.sql)).toEqual(
      expect.arrayContaining(["select ?"]),
    );
    expect(slowQueries()[0].count).toBe(2);
  });

  it("times a MySQL connection until its command ends", () => {
    const pool = timeMysqlPool(new EventEmitter());
    const command = new EventEmitter();
    const connection = {
      query: (_sql: unknown) => command,
      execute: (_sql: unknown) => command,
    };
    pool.emit("connection", connection);
    connection.query({ sql: "select * from t where a = 'x'" });
    expect(slowQueries()).toHaveLength(0);
    command.emit("end");
    expect(slowQueries()[0].sql).toBe("select * from t where a = ?");
  });

  it("leaves the drivers alone when turned off", () => {
    process.env.DATABASE_SLOW_QUERY_MS = "0";
    const db = new Database(":memory:");
    const prepare = db.prepare;
    expect(timeSqlite(db).prepare).toBe(prepare);
    const pool = timePgPool(new EventEmitter());
    expect(pool.listenerCount("connect")).toBe(0);
    expect(timeMysqlPool(pool).listenerCount("connection")).toBe(0);
    db.close();
  });
});
