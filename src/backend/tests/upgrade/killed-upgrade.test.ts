import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  oldDatabase,
  oldEncryptionKey,
  type OldVersion,
} from "../fixtures/old-database.js";

/**
 * Upgrades old databases and keeps what was on the disk after each step that
 * wrote something. Then starts again from those, as after a kill or a power
 * cut, and expects the database an upgrade without a break makes.
 *
 * A few steps of each version by default, KILL_EVERY_STEP=1 for all of them.
 */

// Only their tables and moved data matter here, not what they do once started.
vi.mock("../../features/modules.js", () => ({
  FEATURE_MODULES: new Proxy(
    {},
    { get: () => async () => ({ start: async () => undefined }) },
  ),
}));
// Runs in the background and would write into the next start's database.
vi.mock(
  "../../hosts/defaults/recompute.js",
  async (original: () => Promise<object>) => ({
    ...(await original()),
    recomputeEverything: () => undefined,
  }),
);

const EVERY_STEP = process.env.KILL_EVERY_STEP === "1";
const SAMPLES = 12;

let dir: string;
let file: string;
let onWrite: ((data: Buffer) => void) | null = null;
const undo: Array<() => void> = [];

/** Calls onWrite after each call that changed the file. */
function watchWrites(): void {
  let last = "";
  const look = () => {
    if (!onWrite || !fs.existsSync(file)) return;
    // A rollback journal means a transaction is still open.
    if (fs.existsSync(`${file}-journal`)) return;
    // SQLite counts every commit in its header.
    const handle = fs.openSync(file, "r");
    const header = Buffer.alloc(100);
    fs.readSync(handle, header);
    fs.closeSync(handle);
    const now = header.toString("hex");
    if (now === last) return;
    last = now;
    onWrite(fs.readFileSync(file));
  };
  const probe = new Database(":memory:");
  const targets: Array<[object, string[]]> = [
    [Database.prototype, ["exec"]],
    [Object.getPrototypeOf(probe.prepare("SELECT 1")), ["run", "get", "all"]],
  ];
  probe.close();
  for (const [prototype, names] of targets) {
    const methods = prototype as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    for (const name of names) {
      const original = methods[name];
      methods[name] = function (this: unknown, ...args: unknown[]) {
        const result = original.apply(this, args);
        look();
        return result;
      };
      undo.push(() => (methods[name] = original));
    }
  }
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-killed-"));
  file = path.join(dir, "db.sqlite");
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("ALLOW_EMPTY_DATA_DIR", "true");
  vi.stubEnv("VERSION", "27.1.0");
  vi.stubEnv("DATABASE_KEY", "a".repeat(64));
  vi.stubEnv("DB_FILE_ENCRYPTION", "false");
  vi.stubEnv("JWT_SECRET", "b".repeat(64));
  watchWrites();
});

afterAll(() => {
  for (const back of undo) back();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function start(data: Buffer): Promise<void> {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir);
  fs.writeFileSync(file, data);
  const db = await import("../../database/db/index.js");
  const { runCoreBootMigrations } = await import("../../boot.js");
  const { initializePlugins } = await import("../../plugins/index.js");
  const { startBuiltInFeature } = await import("../../features/runtime.js");
  const { runPluginDataMigrations } =
    await import("../../upgrade/boot-migrations.js");
  await db.initializeDatabase();
  await runCoreBootMigrations();
  await initializePlugins({ startFeature: startBuiltInFeature });
  await runPluginDataMigrations();
  onWrite = null;
  db.closeDatabase();
}

type Content = Record<string, string[]>;

const DATES =
  /20\d\d-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?|\b1[78]\d{11}\b|\b1[78]\d{8}\b/g;

/** Every table's columns, indexes and rows, with today's times taken out. */
function content(): { schema: string[]; rows: Content } {
  const db = new Database(file, { readonly: true });
  const day = Date.now() - 86_400_000;
  const steady = (text: string) =>
    text.replace(DATES, (found) => {
      const number = Number(found);
      const at = Number.isNaN(number)
        ? Date.parse(/Z$/.test(found) ? found : `${found.replace(" ", "T")}Z`)
        : number < 1e11
          ? number * 1000
          : number;
      return at > day ? "<now>" : found;
    });
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .pluck()
    .all() as string[];
  const schema: string[] = [];
  const rows: Content = {};
  for (const table of tables) {
    const columns = db.pragma(`table_xinfo("${table}")`) as Array<{
      name: string;
      type: string;
    }>;
    schema.push(...columns.map(({ name, type }) => `${table}.${name} ${type}`));
    const keyed = /^(settings|plugin_\w+)$/.test(table);
    for (const row of db.prepare(`SELECT * FROM "${table}"`).all() as Array<
      Record<string, unknown>
    >) {
      for (const [name, value] of Object.entries(row)) {
        const at = `${table}.${name}${keyed ? `[${row.plugin_id ?? ""} ${row.key ?? ""}]` : ""}`;
        (rows[at] ??= []).push(
          value === null ? "<null>" : steady(String(value)) || "<empty>",
        );
      }
    }
  }
  schema.push(
    ...(db
      .prepare(
        "SELECT type || ' ' || name FROM sqlite_master WHERE type <> 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .pluck()
      .all() as string[]),
  );
  expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  expect(db.pragma("foreign_key_check")).toEqual([]);
  db.close();
  for (const values of Object.values(rows)) values.sort();
  return {
    // A second start adds these. Their columns are unique without them.
    schema: schema
      .filter(
        (line) => !/^index idx_p_(homepage|vault)_\w+_sync_id$/.test(line),
      )
      .sort(),
    rows,
  };
}

/** Ids and sealed values are new each time: only set or not is compared. */
function differences(good: Content, other: Content, random: Set<string>) {
  const plain = (key: string, values: string[] = []) =>
    random.has(key)
      ? values.map((v) => (/^<(null|empty)>$/.test(v) ? v : "<set>")).sort()
      : values;
  return [...new Set([...Object.keys(good), ...Object.keys(other)])].filter(
    (key) =>
      JSON.stringify(plain(key, good[key])) !==
      JSON.stringify(plain(key, other[key])),
  );
}

describe.each<OldVersion>(["26.10.0", "26.11.3", "26.12.2"])(
  "an upgrade from %s that is killed",
  (version) => {
    it(
      "ends with the same database after the next start",
      async () => {
        vi.stubEnv("ENCRYPTION_KEY", oldEncryptionKey(version));
        const steps: Buffer[] = [];
        onWrite = (data) => steps.push(data);
        await start(oldDatabase(version));
        const good = content();
        await start(oldDatabase(version));
        const twin = content();
        const random = new Set(differences(good.rows, twin.rows, new Set()));
        expect(steps.length).toBeGreaterThan(20);

        const every = EVERY_STEP
          ? 1
          : Math.max(1, Math.floor(steps.length / SAMPLES));
        const wrong: string[] = [];
        for (let i = 0; i < steps.length; i += every) {
          await start(steps[i]);
          const after = content();
          const at = `killed after write ${i + 1} of ${steps.length}`;
          expect(after.schema, at).toEqual(good.schema);
          for (const key of differences(good.rows, after.rows, random)) {
            wrong.push(
              `${at}: ${key} is ${after.rows[key]}, not ${good.rows[key]}`,
            );
          }
        }
        expect(wrong).toEqual([]);
      },
      EVERY_STEP ? 900_000 : 60_000,
    );
  },
);
