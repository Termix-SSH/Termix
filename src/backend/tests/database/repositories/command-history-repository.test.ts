/**
 * Command history across hosts, on the database TEST_DIALECT names. The
 * dialects job runs it on Postgres and MySQL.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { TestSqliteDatabase, testDialect } from "./test-support.js";
import { DATABASE_DIALECT_ENV } from "../../../database/db/dialect.js";
import { splitStatements } from "../../../plugins/migrations.js";
import { buildTable } from "../../../plugins/table-builder.js";
import { migrations } from "../../../features/ssh-terminal/migrations.js";
import {
  commandHistory,
  type CommandHistoryRow,
} from "../../../features/ssh-terminal/tables.js";
import {
  createHistoryRepository,
  type HistoryRepository,
} from "../../../features/ssh-terminal/history-repository.js";
import type { FeatureTable } from "../../../features/types.js";

const dialect = testDialect();
const TABLE = "p_ssh_terminal_command_history";
const drop = sql.raw(`DROP TABLE IF EXISTS ${TABLE}`);

let database: TestSqliteDatabase;
let history: HistoryRepository;

beforeEach(async () => {
  vi.stubEnv(DATABASE_DIALECT_ENV, dialect);
  database = new TestSqliteDatabase();
  const context = await database.connect();
  await database.exec(`
    INSERT INTO users (id, username, password_hash) VALUES ('user-1', 'one', 'x');
    INSERT INTO users (id, username, password_hash) VALUES ('user-2', 'two', 'x');
    INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type)
      VALUES (1, 'user-1', 'web', '10.0.0.1', 22, 'root', 'password');
    INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type)
      VALUES (2, 'user-1', 'db', '10.0.0.2', 22, 'root', 'password');
  `);
  await database.run(drop);
  await database.run(sql.raw("DROP TABLE IF EXISTS command_history"));
  for (const migration of migrations[dialect]!) {
    for (const statement of splitStatements(migration.sql)) {
      await database.run(sql.raw(statement));
    }
  }
  history = createHistoryRepository(
    {
      define: () => {
        throw new Error("not used");
      },
      client: () => context.drizzle as never,
      persist: async () => {},
      dialect,
    },
    buildTable(
      "ssh-terminal",
      commandHistory,
    ) as FeatureTable<CommandHistoryRow>,
  );
}, 60_000);

afterEach(async () => {
  await database.run(drop);
  await database.close();
  vi.unstubAllEnvs();
});

const at = (day: number) => `2026-03-0${day}T00:00:00.000Z`;

async function fill() {
  await history.create("user-1", 1, "ls", at(1));
  await history.create("user-1", 2, "Docker PS", at(2));
  await history.create("user-2", 1, "docker secret of two", at(2));
  await history.create("user-1", 1, "docker logs 100%_done!", at(3));
  await history.create("user-1", 1, "ls", at(4));
  await history.create("user-1", 2, "ls", at(5));
}

const lines = async (
  filter: Parameters<HistoryRepository["search"]>[1],
  before?: number,
  limit = 50,
) => {
  const page = await history.search("user-1", filter, before, limit);
  return {
    ...page,
    entries: page.entries.map((entry) => `${entry.hostId} ${entry.command}`),
  };
};

describe(`command history on ${dialect}`, () => {
  it("lists every host of one person, newest first", async () => {
    await fill();
    expect((await lines({})).entries).toEqual([
      "2 ls",
      "1 ls",
      "1 docker logs 100%_done!",
      "2 Docker PS",
    ]);
  });

  it("finds text in any case and takes %, _ and ! as typed", async () => {
    await fill();
    expect((await lines({ text: "dOcKeR" })).entries).toEqual([
      "1 docker logs 100%_done!",
      "2 Docker PS",
    ]);
    expect((await lines({ text: "%_d" })).entries).toHaveLength(1);
    expect((await lines({ text: "e!" })).entries).toHaveLength(1);
    expect((await lines({ text: "l%s" })).entries).toEqual([]);
    expect((await lines({ text: "l_" })).entries).toEqual([]);
  });

  it("narrows by host and time", async () => {
    await fill();
    expect((await lines({ hostId: 2 })).entries).toEqual([
      "2 ls",
      "2 Docker PS",
    ]);
    expect((await lines({ since: at(2), until: at(4) })).entries).toEqual([
      "1 docker logs 100%_done!",
      "2 Docker PS",
    ]);
  });

  it("pages without losing or repeating anything", async () => {
    for (let i = 0; i < 7; i++) {
      await history.create("user-1", (i % 2) + 1, `echo ${i}`, at(1));
    }
    const seen: string[] = [];
    let before: number | undefined;
    do {
      const page = await lines({}, before, 3);
      seen.push(...page.entries.map((entry) => entry.slice(2)));
      before = page.next ?? undefined;
    } while (before !== undefined);
    expect(seen).toEqual([6, 5, 4, 3, 2, 1, 0].map((i) => `echo ${i}`));
  });

  it("counts and deletes only what matches, and only one person's", async () => {
    await fill();
    expect(await history.count("user-1", { text: "docker" })).toBe(2);
    await history.deleteMatching("user-1", { text: "docker" });
    expect((await lines({})).entries).toEqual(["2 ls", "1 ls"]);
    expect(await history.count("user-2", {})).toBe(1);

    const ids = await history.findIds("user-1", (command) => command === "ls");
    expect(ids).toHaveLength(3);
    await history.deleteIds("user-2", ids);
    expect(await history.count("user-1", {})).toBe(3);
    await history.deleteIds("user-1", ids);
    expect(await history.count("user-1", {})).toBe(0);
  });
});
