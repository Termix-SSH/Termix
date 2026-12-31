/**
 * Moves a server with a row in every table through all three databases, both
 * ways around. Needs TEST_POSTGRES_URL and TEST_MYSQL_URL, which pr-check.yml
 * sets. Point them at scratch databases: every Termix table in them is dropped.
 */

import crypto from "node:crypto";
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
import { connectRemoteDatabase } from "../../database/db/connect.js";
import type { DatabaseDialect } from "../../database/db/dialect.js";
import {
  moveDatabase,
  type MoveOptions,
  type MoveResult,
} from "../../server-backup/move-database.js";
import {
  openRemoteSession,
  type RemoteDialect,
  type RemoteSession,
} from "../../server-backup/remote-session.js";
import { dropTermixTables } from "../../server-backup/write-database.js";
import {
  fillSqlite,
  makeServer,
  openSqlite,
  readSqlite,
  runAs,
  STRANGE,
  VERSION,
  type Content,
  type TestServer,
} from "./support.js";

const urls = {
  postgres: process.env.TEST_POSTGRES_URL,
  mysql: process.env.TEST_MYSQL_URL,
};
const live = Boolean(urls.postgres && urls.mysql);
const SEALED = JSON.stringify({
  data: crypto.randomBytes(48).toString("base64"),
  iv: "aXY=",
  recordId: "7",
});
const LONG = "é".repeat(60_000);
const HOSTS = 40;

const pools = new Map<RemoteDialect, unknown>();
async function pool(dialect: RemoteDialect) {
  if (!pools.has(dialect)) {
    pools.set(
      dialect,
      await connectRemoteDatabase(dialect, { DATABASE_URL: urls[dialect] }),
    );
  }
  return pools.get(dialect);
}
async function on<T>(
  dialect: RemoteDialect,
  work: (session: RemoteSession) => Promise<T>,
): Promise<T> {
  const session = await openRemoteSession(dialect, await pool(dialect));
  try {
    return await work(session);
  } finally {
    session.close();
  }
}

let server: TestServer;
const database = () => path.join(server.dir, "db.sqlite.pages");
const hashOf = (file: string) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const PLUGIN = {
  sqlite: `CREATE TABLE "p_hello_note" ("id" integer PRIMARY KEY AUTOINCREMENT, "user_id" text NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE, "done" integer, "bytes" blob, "weight" real, "total" integer, "made" text, "extra" text);`,
  postgres: `CREATE TABLE "p_hello_note" ("id" serial PRIMARY KEY, "user_id" varchar(255) NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE, "done" boolean, "bytes" bytea, "weight" double precision, "total" bigint, "made" timestamp with time zone, "extra" jsonb);`,
  mysql:
    "CREATE TABLE `p_hello_note` (`id` int AUTO_INCREMENT PRIMARY KEY, `user_id` varchar(255) NOT NULL, `done` boolean, `bytes` longblob, `weight` double, `total` bigint, `made` datetime(6), `extra` json, FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE);",
};

async function fill(): Promise<void> {
  await fillSqlite(server);
  for (const [dialect, sql] of Object.entries(PLUGIN)) {
    const dir = path.join(server.dir, "plugins/hello/migrations", dialect);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "0000_start.sql"), sql);
  }
  const db = openSqlite(server);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = OFF");
  const setting = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  setting.run("termix_last_version", VERSION);
  // Two keys only capitals tell apart, and a value longer than MySQL's TEXT.
  setting.run("Twin", "upper");
  setting.run("twin", "lower");
  setting.run("long", LONG);
  const host = db.prepare(
    "INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type, password, pin) VALUES (?, '1', ?, '10.0.0.1', 22, 'root', 'password', ?, ?)",
  );
  for (let i = 0; i < HOSTS; i++) {
    host.run(100 + i, `${STRANGE} ${i}`, SEALED, i % 2);
  }
  db.prepare(
    "UPDATE sqlite_sequence SET seq = 900 WHERE name = 'ssh_data'",
  ).run();
  db.exec(PLUGIN.sqlite);
  db.prepare(
    "INSERT INTO p_hello_note VALUES (3, '1', 1, ?, 0.1, ?, ?, ?)",
  ).run(
    Buffer.from([0, 255, 10]),
    9_007_199_254_740_993n,
    "2026-03-01T10:00:00.250+02:00",
    '{"b": 1, "a": ["x", null]}',
  );
  db.close();
}

const move = async (
  from: DatabaseDialect,
  to: DatabaseDialect,
  options: Partial<MoveOptions> = {},
): Promise<MoveResult> => {
  runAs(server);
  const end = async (dialect: DatabaseDialect) => ({
    dialect,
    db: dialect === "sqlite" ? undefined : await pool(dialect),
  });
  return moveDatabase({
    dataDir: server.dir,
    version: VERSION,
    from: await end(from),
    to: await end(to),
    ...options,
  });
};

/** Postgres and MySQL still have a few empty tables SQLite never made. */
const counts = ({ tables }: MoveResult) =>
  Object.fromEntries(
    tables.filter(({ rows }) => rows > 0).map(({ name, rows }) => [name, rows]),
  );

const columnsNow = new Map(
  Object.values(schema)
    .filter((value) => is(value, Table))
    .map((table) => [
      getTableName(table as Table),
      Object.values(getTableColumns(table as Table)).map(({ name }) => name),
    ]),
);

/** Lists of migrations are made new, and this plugin has a type of its own. */
const comparable = (content: Content) =>
  Object.fromEntries(
    Object.entries(content)
      .filter(([name]) => !/_migrations$|^p_hello_note$/.test(name))
      .map(([name, rows]) => [
        name,
        rows
          .map((row) =>
            // Without the columns nothing reads any more.
            JSON.stringify(row, columnsNow.get(name) ?? Object.keys(row)),
          )
          .sort(),
      ]),
  );

beforeEach(async () => {
  server = makeServer();
  runAs(server);
  await fill();
  if (!live) return;
  await on("postgres", dropTermixTables);
  await on("mysql", async (session) => {
    await dropTermixTables(session);
    await session.query(
      "ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
    );
  });
}, 60_000);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(server.dir, { recursive: true, force: true });
});
afterAll(async () => {
  for (const [dialect, db] of pools) {
    await on(dialect, dropTermixTables);
    await (db as { $client: { end(): Promise<void> } }).$client.end();
  }
});

describe.skipIf(!live)("moving a server to another database", () => {
  it("needs this version on the old database and another type", async () => {
    await expect(move("sqlite", "sqlite")).rejects.toThrow("already");
    await expect(
      move("sqlite", "postgres", {
        version: "99.1.0",
        to: { dialect: "postgres" },
      }),
    ).rejects.toThrow(`last used by Termix ${VERSION}`);
  });

  it("refuses while something writes to the old database", async () => {
    const other = openSqlite(server);
    other.exec("BEGIN IMMEDIATE");
    await expect(
      move("sqlite", "postgres", { to: { dialect: "postgres" } }),
    ).rejects.toMatchObject({ code: "busy" });
    other.close();
  }, 20_000);

  for (const [first, second] of [
    ["postgres", "mysql"],
    ["mysql", "postgres"],
  ] as const) {
    it(`goes SQLite, ${first}, ${second}, SQLite and back to the same`, async () => {
      const before = {
        file: hashOf(database()),
        names: fs.readdirSync(server.dir),
      };
      const content = comparable(await readSqlite(server));
      const one = await move("sqlite", first);
      expect(hashOf(database())).toBe(before.file);
      expect(fs.readdirSync(server.dir)).toEqual(before.names);
      expect(one.tables.length).toBeGreaterThan(60);
      expect(one.changed.map(({ table }) => table)).toEqual([]);

      const two = await move(first, second);
      expect(counts(two)).toEqual(counts(one));

      const old = path.join(server.dir, "old");
      fs.mkdirSync(old);
      await expect(move(second, "sqlite")).rejects.toMatchObject({
        code: "notEmpty",
      });
      fs.renameSync(database(), path.join(old, "db.sqlite.pages"));
      const three = await move(second, "sqlite");
      expect(counts(three)).toEqual(counts(one));
      expect(comparable(await readSqlite(server))).toEqual(content);

      const db = openSqlite(server);
      const get = (sql: string) => db.prepare(sql).pluck().get();
      expect(get("SELECT value FROM settings WHERE key = 'long'")).toBe(LONG);
      expect(get("SELECT value FROM settings WHERE key = 'Twin'")).toBe(
        "upper",
      );
      expect(get("SELECT value FROM settings WHERE key = 'twin'")).toBe(
        "lower",
      );
      expect(get("SELECT password FROM ssh_data WHERE id = 107")).toBe(SEALED);
      expect(get("SELECT name FROM ssh_data WHERE id = 107")).toBe(
        `${STRANGE} 7`,
      );
      expect(get("SELECT count(*) FROM sessions")).toBe(1);
      expect(
        get("SELECT seq FROM sqlite_sequence WHERE name = 'ssh_data'"),
      ).toBe(900);
      expect(
        db.prepare("SELECT * FROM p_hello_note").safeIntegers(true).get(),
      ).toMatchObject({
        id: 3n,
        done: 1n,
        bytes: Buffer.from([0, 255, 10]),
        weight: 0.1,
        total: 9_007_199_254_740_993n,
        made: expect.stringContaining("2026-03-01 08:00:00.25"),
      });
      expect(db.pragma("foreign_key_check")).toEqual([]);
      db.close();
    }, 180_000);
  }

  it("leaves no empty login columns for the first start to fill", async () => {
    for (const dialect of ["postgres", "mysql"] as const) {
      await move("sqlite", dialect);
      const rows = await on(dialect, (session) =>
        session.query<{ name: string }>(
          `SELECT column_name AS name FROM information_schema.columns WHERE table_name IN ('ssh_data', 'users') AND table_schema = ${dialect === "postgres" ? "current_schema()" : "DATABASE()"}`,
        ),
      );
      const names = rows.map(({ name }) => name);
      expect(names).toContain("username");
      expect(names).not.toContain("rdp_user");
      expect(names).not.toContain("rdp_credential_id");
      expect(names).not.toContain("totp_secret");
    }
  }, 120_000);

  it("numbers new rows after the moved ones", async () => {
    await move("sqlite", "postgres");
    const [host] = await on("postgres", (session) =>
      session.query<{ id: number }>(
        "INSERT INTO ssh_data (user_id, ip, port, username, auth_type) VALUES ('1', 'a', 22, 'b', 'none') RETURNING id",
      ),
    );
    expect(host.id).toBe(901);
    const [note] = await on("postgres", (session) =>
      session.query<{ id: number }>(
        "INSERT INTO p_hello_note (user_id) VALUES ('1') RETURNING id",
      ),
    );
    expect(note.id).toBe(4);
  }, 60_000);

  it("refuses a database a cut off move left behind", async () => {
    await on("postgres", (s) => s.query('CREATE TABLE "users" ("id" text)'));
    await expect(move("sqlite", "postgres")).rejects.toMatchObject({
      code: "notEmpty",
      message: expect.stringContaining("like users"),
    });
    // Not this move's tables, so they are not removed.
    await on("postgres", (s) => s.query("SELECT 1 FROM users"));
  }, 30_000);

  it("empties the new database again and says why it stopped", async () => {
    await on("mysql", (session) =>
      session.query(
        "ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci",
      ),
    );
    await expect(move("sqlite", "mysql")).rejects.toThrow("utf8mb4_bin");
    const left = await on("mysql", (session) => session.query("SHOW TABLES"));
    expect(left).toEqual([]);
  }, 60_000);

  it("keeps rows without a parent, and names plugins that are gone", async () => {
    const db = openSqlite(server);
    db.pragma("foreign_keys = OFF");
    db.prepare("UPDATE ssh_data SET user_id = 'gone' WHERE id = 105").run();
    db.prepare("UPDATE settings SET value = ? WHERE key = 'long'").run("a\0b");
    db.close();
    fs.rmSync(path.join(server.dir, "plugins"), { recursive: true });
    await expect(move("sqlite", "postgres")).rejects.toThrow("p_hello_note");
    const result = await move("sqlite", "postgres", {
      skipRemovedPlugins: true,
    });
    expect(result.leftOut).toContainEqual({ table: "p_hello_note", rows: 1 });
    expect(result.orphans).toEqual(["ssh_data"]);
    expect(result.changed).toEqual([
      { table: "settings", column: "value", rows: 1 },
    ]);
  }, 60_000);

  it("lets nobody write to a Postgres or MySQL source", async () => {
    await move("sqlite", "postgres");
    const refused = on("postgres", async (session) => {
      await session.query("BEGIN");
      await session.query("UPDATE settings SET value = '2' WHERE key = 'twin'");
      await expect(move("postgres", "mysql")).rejects.toMatchObject({
        code: "busy",
      });
    });
    await refused;
  }, 60_000);
});
