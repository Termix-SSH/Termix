/**
 * Deleting an account leaves nothing of it behind. Every table of the core
 * and of the built-in features gets rows that name the account in one column
 * at a time, so a new table is covered without a change here.
 */
import fs from "node:fs";
import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addUsers, openRealDatabase } from "../fixtures/real-database.js";

const dataDir = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/termix-delete-user-${process.pid}`;
  process.env.DATA_DIR = dir;
  return dir;
});
vi.mock("../../logging/logger.js", async (original) => {
  const real = await original<Record<string, unknown>>();
  const quiet = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  };
  return Object.fromEntries(
    Object.entries(real).map(([name, value]) => [
      name,
      name.endsWith("Logger") ? quiet : value,
    ]),
  );
});

const LEAVER = "leaver-0f3a";
const OTHER = "other-77c1";

/** The account on the other server, which this one knows nothing about. */
const ELSEWHERE = new Set(["sync_link.remote_user_id"]);

interface Column {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

let sqlite: Database.Database;

const tables = (): string[] =>
  sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .pluck()
    .all()
    .map(String)
    .filter((name) => name !== "sqlite_sequence" && name !== "users");

const columnsOf = (table: string) =>
  sqlite.pragma(`table_info("${table}")`) as Column[];

const namesUser = (table: string, column: string): boolean =>
  !ELSEWHERE.has(`${table}.${column}`) &&
  ((
    sqlite.pragma(`foreign_key_list("${table}")`) as {
      from: string;
      table: string;
    }[]
  ).some((key) => key.from === column && key.table === "users") ||
    /(^|_)(user_id|by)$/.test(column));

/** One row, with `column` naming the leaver and every other account the other. */
function seed(table: string, column: string, id: number): void {
  const row: Record<string, unknown> = {};
  for (const { name, type, notnull, dflt_value, pk } of columnsOf(table)) {
    if (name === column) row[name] = LEAVER;
    else if (namesUser(table, name)) row[name] = notnull ? OTHER : null;
    else if (/int|real|numeric/i.test(type)) {
      if (pk || notnull) row[name] = dflt_value && !pk ? undefined : id;
    } else if (pk || (notnull && dflt_value === null)) row[name] = `x${id}`;
    if (row[name] === undefined) delete row[name];
  }
  const names = Object.keys(row);
  sqlite
    .prepare(
      `INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join()}) VALUES (${names.map(() => "?").join()})`,
    )
    .run(...Object.values(row));
}

/** Every column that still holds the leaver's id somewhere. */
const leftovers = (): string[] =>
  [...tables(), "users"].flatMap((table) =>
    columnsOf(table)
      .filter(({ name }) =>
        sqlite
          .prepare(`SELECT 1 FROM "${table}" WHERE instr("${name}", ?) LIMIT 1`)
          .get(LEAVER),
      )
      .map(({ name }) => `${table}.${name}`),
  );

beforeAll(async () => {
  fs.mkdirSync(dataDir, { recursive: true });
  ({ sqlite } = await openRealDatabase());
  const { startBuiltInFeature } = await import("../../features/runtime.js");
  const { BUILT_IN_FEATURES } = await import("../../features/list.js");
  const install = sqlite.prepare(
    "INSERT INTO plugins (id, name, version, state, manifest_json) VALUES (?, ?, '1.0.0', 'enabled', '{}')",
  );
  for (const { manifest } of BUILT_IN_FEATURES) {
    install.run(manifest.id, manifest.id);
    await startBuiltInFeature(manifest);
  }
}, 60_000);

// The features keep their timers, so the database stays open under them.
afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("deleting an account", () => {
  it("leaves its id in no table", async () => {
    addUsers(sqlite, LEAVER, OTHER);
    sqlite.pragma("foreign_keys = OFF");
    const seeded = tables().flatMap((table) =>
      columnsOf(table)
        .filter(({ name }) => namesUser(table, name))
        .map(({ name }) => ({ table, name })),
    );
    seeded.forEach(({ table, name }, index) => seed(table, name, index + 1000));
    sqlite
      .prepare("INSERT INTO settings (key, value) VALUES (?, 'x')")
      .run(`user_theme_${LEAVER}`);
    sqlite.pragma("foreign_keys = ON");
    expect(leftovers()).toEqual(
      expect.arrayContaining(
        seeded.map(({ table, name }) => `${table}.${name}`),
      ),
    );

    const { deleteUserAndRelatedData } =
      await import("../../users/delete-user-data.js");
    const { pluginEvents, TOPICS } = await import("../../plugins/events.js");
    const hosts = sqlite
      .prepare("SELECT id FROM ssh_data WHERE user_id = ?")
      .pluck()
      .all(LEAVER);
    const gone: unknown[] = [];
    const stop = pluginEvents.on(TOPICS.hostDeleted, (payload) => {
      gone.push((payload as { hostId: number }).hostId);
    });
    await deleteUserAndRelatedData(LEAVER);
    stop();
    // Whoever still has a session on one of their hosts is told.
    expect(hosts.length).toBeGreaterThan(0);
    expect(gone).toEqual(hosts);

    await vi.waitFor(() => expect(leftovers()).toEqual([]));
  });
});
