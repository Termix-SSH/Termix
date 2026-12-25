import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DatabaseContext } from "../../../database/repositories/database-context.js";
import { TestSqliteDatabase } from "./test-support.js";
import {
  listColumns,
  listForeignKeys,
  selectRows,
  deleteRow,
} from "../../../trash/raw-rows.js";
import { restoreRows } from "../../../trash/restore.js";
import { snapshotRows, type TrashPayload } from "../../../trash/snapshot.js";

/** Runs on SQLite, Postgres and MySQL, see test-support.ts. */

let db: TestSqliteDatabase;
let context: DatabaseContext;

beforeEach(async () => {
  db = new TestSqliteDatabase();
  context = await db.connect();
  await db.exec(`
    INSERT INTO users (id, username, password_hash) VALUES ('u1', 'one', ''), ('u2', 'two', '');
    INSERT INTO ssh_credentials (id, user_id, name, auth_type, username) VALUES (7, 'u1', 'login', 'password', 'root');
    INSERT INTO ssh_data (id, user_id, ip, port, username, auth_type) VALUES (1, 'u1', '10.0.0.1', 22, 'root', 'password');
    INSERT INTO ssh_data (id, user_id, ip, port, username, auth_type, credential_id, parent_host_id) VALUES (2, 'u1', '10.0.0.2', 22, 'root', 'credential', 7, 1);
    INSERT INTO ssh_data (id, user_id, ip, port, username, auth_type, parent_host_id) VALUES (3, 'u1', '10.0.0.3', 22, 'root', 'password', 2);
    INSERT INTO host_access (id, host_id, user_id, granted_by, permission_level) VALUES (5, 2, 'u2', 'u1', 'view');
    INSERT INTO host_protocol_auth (id, host_id, user_id, protocol, auth_type, password) VALUES (9, 2, 'u1', 'rdp', 'direct', 'sealed');
  `);
});

afterEach(() => db.close());

const ids = async (table: string) =>
  (
    await db.query<{ id: number }>(
      sql`SELECT id FROM ${sql.identifier(table)} ORDER BY id`,
    )
  ).map((row) => Number(row.id));

/** Through JSON, as it is stored. */
async function trashed(table: string, id: number): Promise<TrashPayload> {
  const payload = (await snapshotRows(context, table, [id])).get(id)!;
  await deleteRow(context, table, id);
  return JSON.parse(JSON.stringify(payload)) as TrashPayload;
}

describe("the keys between tables", () => {
  it("are read from the database", async () => {
    const keys = await listForeignKeys(context);
    expect(keys).toContainEqual({
      table: "host_access",
      column: "host_id",
      target: "ssh_data",
      targetColumn: "id",
      onDelete: "cascade",
    });
    expect(
      keys.find(
        (key) => key.table === "ssh_data" && key.column === "parent_host_id",
      ),
    ).toMatchObject({ target: "ssh_data", onDelete: "null" });
    expect(await listColumns(context, "ssh_data")).toContain("sync_id");
    expect((await listColumns(context, "no_such_table")).size).toBe(0);
  });
});

describe("a row taken out and put back", () => {
  it("keeps its id, what hangs off it and what pointed at it", async () => {
    const before = await selectRows(context, "ssh_data", "id", [1, 2, 3]);
    const access = await selectRows(context, "host_access", "id", [5]);
    const login = await selectRows(context, "host_protocol_auth", "id", [9]);
    const payload = await trashed("ssh_data", 2);
    expect(await ids("ssh_data")).toEqual([1, 3]);
    expect(await ids("host_access")).toEqual([]);

    const notes = await restoreRows(context, [payload]);
    expect([...notes]).toEqual([]);
    const byId = (rows: Array<Record<string, unknown>>) =>
      [...rows].sort((a, b) => Number(a.id) - Number(b.id));
    expect(
      byId(await selectRows(context, "ssh_data", "id", [1, 2, 3])),
    ).toEqual(byId(before));
    expect(await selectRows(context, "host_access", "id", [5])).toEqual(access);
    expect(await selectRows(context, "host_protocol_auth", "id", [9])).toEqual(
      login,
    );
  });

  it("leaves a host alone that has another parent by now", async () => {
    const payload = await trashed("ssh_data", 2);
    await db.exec("UPDATE ssh_data SET parent_host_id = 1 WHERE id = 3");
    await restoreRows(context, [payload]);
    const [row] = await selectRows(context, "ssh_data", "id", [3]);
    expect(Number(row.parent_host_id)).toBe(1);
  });

  it("puts nothing back when one of several can not come", async () => {
    const first = await trashed("ssh_data", 1);
    const second = await trashed("ssh_data", 2);
    await db.exec(
      "INSERT INTO ssh_data (id, user_id, ip, port, username, auth_type) VALUES (2, 'u2', '10.0.0.9', 22, 'x', 'none')",
    );
    await expect(restoreRows(context, [first, second])).rejects.toMatchObject({
      code: "id_taken",
    });
    expect(await ids("ssh_data")).toEqual([2, 3]);
  });

  it("does without the credential, parent and people that are gone", async () => {
    const payload = await trashed("ssh_data", 2);
    await deleteRow(context, "ssh_credentials", 7);
    await deleteRow(context, "ssh_data", 1);
    await db.exec("DELETE FROM users WHERE id = 'u2'");
    const notes = await restoreRows(context, [payload]);
    expect([...notes].sort()).toEqual(["credential", "parent", "shares"]);
    const [row] = await selectRows(context, "ssh_data", "id", [2]);
    expect(row).toMatchObject({
      auth_type: "password",
      credential_id: null,
      parent_host_id: null,
    });
  });

  it("copes with a column or table that is no longer there", async () => {
    const payload = await trashed("ssh_data", 2);
    payload.rows[0].row.old_column = "x";
    payload.rows.push({ table: "p_removed_things", row: { id: 1 } });
    const notes = await restoreRows(context, [payload]);
    expect([...notes]).toEqual(["parts"]);
    expect(await ids("ssh_data")).toEqual([1, 2, 3]);
  });
});
