/**
 * A sync pass over many rows: references, records and per row values are read
 * and written for all rows at once, not row by row.
 */
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  drizzle: null as unknown,
  entities: new Map<string, unknown>(),
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentRepositoryContext: () => ({ drizzle: state.drizzle }),
}));
vi.mock("../../crypto/data-crypto.js", () => ({
  DataCrypto: { getUserDataKey: () => null },
}));
vi.mock("../../crypto/system-crypto.js", () => ({
  SystemCrypto: { getInstance: () => ({ getEncryptionKey: async () => "k" }) },
}));
vi.mock("../../database/database-save-trigger.js", () => ({
  DatabaseSaveTrigger: { triggerSave: vi.fn() },
}));
vi.mock("../../logging/logger.js", () => ({
  syncLogger: { warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../plugins/sync-registry.js", () => ({
  getEntity: (type: string) => state.entities.get(type),
  rowSyncs: async () => true,
}));

import type { RegisteredSyncEntity } from "../../plugins/sync-registry.js";
import { listRecords, putRecords, recordKey } from "../../sync/records.js";
import { findStoredIds, loadWireRows } from "../../sync/store.js";

const folders = sqliteTable("folders", {
  id: integer("id").primaryKey(),
  userId: text("user_id").notNull(),
  syncId: text("sync_id"),
});
const notes = sqliteTable("notes", {
  id: integer("id").primaryKey(),
  userId: text("user_id").notNull(),
  folderId: integer("folder_id"),
  syncId: text("sync_id"),
});

const ROWS = 50;
let queries: string[];

function entity(
  type: string,
  table: unknown,
  extra: Partial<RegisteredSyncEntity> = {},
): RegisteredSyncEntity {
  return {
    type,
    table,
    owner: "test",
    order: 1,
    userColumn: "userId",
    readOnlyFields: [],
    encryptedFields: [],
    ...extra,
  } as RegisteredSyncEntity;
}

const noteEntity = (extra?: Partial<RegisteredSyncEntity>) =>
  entity("notes", notes, {
    references: [{ field: "folderId", entityType: "folders" }],
    ...extra,
  } as Partial<RegisteredSyncEntity>);

beforeEach(() => {
  const sqlite = new Database(":memory:");
  sqlite.exec(`
    CREATE TABLE folders (id INTEGER PRIMARY KEY, user_id TEXT, sync_id TEXT);
    CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id TEXT, folder_id INTEGER, sync_id TEXT);
    CREATE TABLE sync_records (
      id INTEGER PRIMARY KEY, user_id TEXT, entity_type TEXT, sync_id TEXT,
      revision INTEGER, seq INTEGER, hash TEXT, deleted INTEGER,
      error TEXT, error_hash TEXT, created_at TEXT, updated_at TEXT
    );
  `);
  for (let id = 1; id <= ROWS; id++) {
    sqlite
      .prepare("INSERT INTO folders VALUES (?, 'u1', ?)")
      .run(id, `folder-${id}`);
    sqlite
      .prepare("INSERT INTO notes VALUES (?, 'u1', ?, ?)")
      .run(id, id, `note-${id}`);
  }
  sqlite.exec("INSERT INTO notes VALUES (900, 'u2', 1, 'note-other')");
  queries = [];
  state.drizzle = drizzle(sqlite, {
    logger: { logQuery: (query) => queries.push(query) },
  });
  state.entities = new Map([["folders", entity("folders", folders)]]);
});

describe("a sync pass over many rows", () => {
  it("reads the rows they point at once", async () => {
    const resolveSyncId = vi.fn(async () => null);
    const { rows } = await loadWireRows(noteEntity(), "u1", {
      resolveSyncId,
      resolveId: async () => null,
    });

    expect(rows.size).toBe(ROWS);
    expect(JSON.stringify(rows.get("note-7")!.wire)).toContain("folder-7");
    expect(resolveSyncId).not.toHaveBeenCalled();
    expect(queries.length).toBeLessThanOrEqual(2);
  });

  it("prepares the values of all rows in one call", async () => {
    const prepareSerialize = vi.fn(
      async (all: Array<Record<string, unknown>>) =>
        async (row: Record<string, unknown>) => ({ ...row, of: all.length }),
    );
    const { rows } = await loadWireRows(
      noteEntity({ prepareSerialize }),
      "u1",
      { resolveSyncId: async () => null, resolveId: async () => null },
    );

    expect(prepareSerialize).toHaveBeenCalledTimes(1);
    expect(rows.get("note-1")!.wire.of).toBe(ROWS);
  });

  it("finds many ids in one query, only the user's own", async () => {
    expect(
      await findStoredIds(noteEntity(), "u1", [
        "note-1",
        "note-2",
        "note-other",
        "gone",
      ]),
    ).toEqual({ "note-1": 1, "note-2": 2 });
    expect(queries).toHaveLength(1);
  });

  it("adds new records together and updates the ones there", async () => {
    const change = (syncId: string, revision: number) => ({
      entityType: "notes",
      syncId,
      current: undefined,
      values: { revision, seq: revision, hash: "h", deleted: false },
    });
    await putRecords(
      "u1",
      Array.from({ length: 250 }, (_, i) => change(`note-${i}`, 1)),
    );
    expect(queries).toHaveLength(2);

    const current = (await listRecords("u1")).get(recordKey("notes", "note-3"));
    await putRecords("u1", [
      { ...change("note-3", 2), current },
      change("note-new", 1),
    ]);
    const records = await listRecords("u1");
    expect(records.size).toBe(251);
    expect(records.get(recordKey("notes", "note-3"))).toMatchObject({
      revision: 2,
      seq: 2,
    });
  });
});
