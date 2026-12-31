import os from "node:os";
import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const migratorMocks = vi.hoisted(() => ({
  pgMigrate: vi.fn(),
  mysqlMigrate: vi.fn(),
  pgDrizzle: vi.fn((opts: { client: unknown }) => ({ __pgConn: opts.client })),
  mysqlDrizzle: vi.fn((opts: { client: unknown }) => ({
    __mysqlConn: opts.client,
  })),
}));

vi.mock("drizzle-orm/node-postgres/migrator", () => ({
  migrate: migratorMocks.pgMigrate,
}));
vi.mock("drizzle-orm/node-postgres", () => ({
  drizzle: migratorMocks.pgDrizzle,
}));
vi.mock("drizzle-orm/mysql2/migrator", () => ({
  migrate: migratorMocks.mysqlMigrate,
}));
vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: migratorMocks.mysqlDrizzle,
}));

const {
  migrationsFolder,
  runRemoteMigrations,
  MIGRATIONS_DIR_ENV,
  PG_MIGRATION_LOCK_KEY,
  MYSQL_MIGRATION_LOCK_NAME,
  MYSQL_MIGRATION_LOCK_TIMEOUT_SEC,
} = await import("../../../database/db/migrate.js");

beforeEach(() => {
  migratorMocks.pgMigrate.mockReset().mockResolvedValue(undefined);
  migratorMocks.mysqlMigrate.mockReset().mockResolvedValue(undefined);
  migratorMocks.pgDrizzle.mockClear();
  migratorMocks.mysqlDrizzle.mockClear();
});

describe("migrationsFolder", () => {
  it("gives each engine its own folder", () => {
    // The generated SQL differs per dialect, so they cannot share one.
    expect(migrationsFolder("postgres", {})).toBe(
      path.resolve(process.cwd(), "drizzle", "postgres"),
    );
    expect(migrationsFolder("mysql", {})).toBe(
      path.resolve(process.cwd(), "drizzle", "mysql"),
    );
  });

  it("honours an explicit root", () => {
    expect(
      migrationsFolder("postgres", { [MIGRATIONS_DIR_ENV]: "/srv/migrations" }),
    ).toBe(path.join("/srv/migrations", "postgres"));
  });

  it("ignores a blank override", () => {
    expect(migrationsFolder("mysql", { [MIGRATIONS_DIR_ENV]: "  " })).toBe(
      path.resolve(process.cwd(), "drizzle", "mysql"),
    );
  });
  it("finds them when started from another folder", () => {
    const here = migrationsFolder("mysql", {});
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(os.tmpdir());
    expect(migrationsFolder("mysql", {})).toBe(here);
    cwd.mockRestore();
  });

});

describe("runRemoteMigrations", () => {
  it("refuses sqlite, which builds its schema elsewhere", () => {
    return expect(
      runRemoteMigrations("sqlite", {} as never),
    ).rejects.toThrow(/SQLite builds its schema in index.ts/);
  });

  it("acquires and releases a PostgreSQL advisory lock on a dedicated pool connection", async () => {
    const events: string[] = [];
    const conn = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        events.push(`${text}:${JSON.stringify(values)}`);
      }),
      release: vi.fn(() => {
        events.push("release");
      }),
    };
    migratorMocks.pgMigrate.mockImplementationOnce(async () => {
      events.push("migrate");
    });

    const db = { $client: { connect: vi.fn(async () => conn) } };
    await runRemoteMigrations("postgres", db as never, {});

    expect(events).toEqual([
      `SELECT pg_advisory_lock($1):[${PG_MIGRATION_LOCK_KEY}]`,
      "migrate",
      `SELECT pg_advisory_unlock($1):[${PG_MIGRATION_LOCK_KEY}]`,
      "release",
    ]);
  });

  it("releases the PostgreSQL advisory lock and connection even when migrate throws", async () => {
    const conn = {
      query: vi.fn(async () => {}),
      release: vi.fn(),
    };
    migratorMocks.pgMigrate.mockRejectedValueOnce(new Error("ddl failed"));

    const db = { $client: { connect: vi.fn(async () => conn) } };
    await expect(
      runRemoteMigrations("postgres", db as never, {}),
    ).rejects.toThrow("ddl failed");

    expect(conn.query).toHaveBeenNthCalledWith(1, "SELECT pg_advisory_lock($1)", [
      PG_MIGRATION_LOCK_KEY,
    ]);
    expect(conn.query).toHaveBeenNthCalledWith(
      2,
      "SELECT pg_advisory_unlock($1)",
      [PG_MIGRATION_LOCK_KEY],
    );
    expect(conn.release).toHaveBeenCalledOnce();
  });

  it("acquires and releases a MySQL GET_LOCK on a dedicated pool connection", async () => {
    const events: string[] = [];
    const conn = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        events.push(`${text}:${JSON.stringify(values)}`);
        return [[{ locked: 1 }]];
      }),
      release: vi.fn(() => {
        events.push("release");
      }),
    };
    migratorMocks.mysqlMigrate.mockImplementationOnce(async () => {
      events.push("migrate");
    });

    const db = {
      $client: {
        promise: () => ({ getConnection: vi.fn(async () => conn) }),
      },
    };
    await runRemoteMigrations("mysql", db as never, {});

    expect(events).toEqual([
      `SELECT GET_LOCK(?, ?) AS locked:["${MYSQL_MIGRATION_LOCK_NAME}",${MYSQL_MIGRATION_LOCK_TIMEOUT_SEC}]`,
      expect.stringContaining("DEFAULT_COLLATION_NAME"),
      "migrate",
      `SELECT RELEASE_LOCK(?):["${MYSQL_MIGRATION_LOCK_NAME}"]`,
      "release",
    ]);
  });

  it.each([
    [
      "utf8mb4_0900_ai_ci",
      ["ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"],
    ],
    [undefined, []],
  ])(
    "gives new MySQL tables the text order of the old ones (%s)",
    async (wanted, expected) => {
      const conn = {
        query: vi.fn(async (text: string) => {
          if (/^SELECT GET_LOCK/.test(text)) return [[{ locked: 1 }]];
          if (/^ALTER/.test(text)) throw new Error("no right to do that");
          return [wanted ? [{ wanted }] : []];
        }),
        release: vi.fn(),
      };
      await runRemoteMigrations(
        "mysql",
        {
          $client: { promise: () => ({ getConnection: async () => conn }) },
        } as never,
        {},
      );
      const altered = conn.query.mock.calls
        .map(([text]) => text)
        .filter((text) => /^ALTER/.test(text));
      expect(altered).toEqual(expected);
      expect(migratorMocks.mysqlMigrate).toHaveBeenCalledOnce();
    },
  );

  describe("after a MySQL start that was cut off in a migration", () => {
    const failing = (errno: number, message = "") =>
      Object.assign(new Error(message), { errno });
    const noted = "insert into `__drizzle_migrations` (`hash`) values ('a')";

    /** Runs the statements as drizzle does. Errors are by statement. */
    async function run(statements: string[], errors: Record<string, Error>) {
      const conn = {
        query: vi.fn(async (text: string | { sql: string }) => {
          const sql = typeof text === "string" ? text : text.sql;
          if (errors[sql]) throw errors[sql];
          return [[{ locked: 1 }]];
        }),
        release: vi.fn(),
      };
      migratorMocks.mysqlMigrate.mockImplementationOnce(async (db) => {
        for (const sql of statements) await db.__mysqlConn.query({ sql });
      });
      await runRemoteMigrations(
        "mysql",
        {
          $client: { promise: () => ({ getConnection: async () => conn }) },
        } as never,
        {},
      );
    }

    it("skips what the first migration already did", () =>
      expect(
        run(["table", "column", "key", "index", noted], {
          table: failing(1050),
          column: failing(1060),
          key: failing(1005, "Can't create table (errno: 121 duplicate key)"),
        }),
      ).resolves.toBeUndefined());

    it("still stops at another error", () =>
      expect(run(["a"], { a: failing(1005, "errno: 150") })).rejects.toThrow(
        "errno: 150",
      ));

    it("still stops in a later migration, which can't be half done", () =>
      expect(
        run([noted, "table"], { table: failing(1050, "exists") }),
      ).rejects.toThrow("exists"));
  });

  it("fails without running migrate or RELEASE_LOCK if MySQL GET_LOCK times out", async () => {
    const conn = {
      query: vi.fn(async () => [[{ locked: 0 }]]),
      release: vi.fn(),
    };
    const db = {
      $client: {
        promise: () => ({ getConnection: vi.fn(async () => conn) }),
      },
    };

    await expect(
      runRemoteMigrations("mysql", db as never, {}),
    ).rejects.toThrow(/Failed to acquire MySQL migration lock/);
    expect(migratorMocks.mysqlMigrate).not.toHaveBeenCalled();
    expect(conn.query).toHaveBeenCalledTimes(1);
    expect(conn.release).toHaveBeenCalledOnce();
  });

  it("falls back to db.execute when $client pool is absent in test mocks", async () => {
    const execute = vi.fn(async () => [[{ locked: 1 }]]);
    const db = { execute };

    await runRemoteMigrations("postgres", db as never, {});
    expect(execute).toHaveBeenCalledTimes(2);
    expect(migratorMocks.pgMigrate).toHaveBeenCalledOnce();

    execute.mockClear();
    await runRemoteMigrations("mysql", db as never, {});
    expect(execute).toHaveBeenCalledTimes(2);
    expect(migratorMocks.mysqlMigrate).toHaveBeenCalledOnce();
  });
});

// A 26.10.0 database has these times in its journal table. A baseline with
// another one would run again on it.
describe("the 26.10.0 baseline", () => {
  it.each([
    ["sqlite", 65, 1791550495357],
    ["postgres", 70, 1791550496661],
    ["mysql", 70, 1791550497926],
  ])("keeps the last 26.10.0 migration time on %s", (dialect, idx, when) => {
    const { entries } = JSON.parse(
      fs.readFileSync(`drizzle/${dialect}/meta/_journal.json`, "utf8"),
    ) as { entries: Array<{ idx: number; when: number; tag: string }> };
    expect(entries[0]).toMatchObject({
      idx,
      when,
      tag: `00${idx}_baseline_26_10_0`,
    });
    const times = entries.map((entry) => entry.when);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
