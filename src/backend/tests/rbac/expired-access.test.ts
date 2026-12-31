import type Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addUsers, openRealDatabase } from "../fixtures/real-database.js";
import { onAccessChanged } from "../../rbac/access-changed.js";
import { userEvents } from "../../http/user-events.js";
import { dropExpiredAccess } from "../../rbac/expired-access.js";

let sqlite: Database.Database;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ sqlite, close } = await openRealDatabase());
  addUsers(sqlite, "owner", "alice", "bob");
  sqlite.exec(`
    INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type)
    VALUES (1, 'owner', 'web', '10.0.0.1', 22, 'root', 'password');
    INSERT INTO ssh_credentials (id, user_id, name, auth_type)
    VALUES (1, 'owner', 'key', 'password');
  `);
});
afterEach(() => close());

const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = "2999-01-01T00:00:00.000Z";

it("drops shares that ran out and what was passed on from them", async () => {
  for (const [table, target] of [
    ["host_access", "host_id"],
    ["credential_access", "credential_id"],
  ]) {
    sqlite.exec(`
      INSERT INTO ${table} (${target}, user_id, granted_by, permission_level, expires_at)
      VALUES (1, 'alice', 'owner', 'manage', '${PAST}'), (1, 'bob', 'alice', 'manage', NULL);
    `);
  }
  sqlite.exec(`
    INSERT INTO folder_access (owner_user_id, folder, user_id, granted_by, permission_level, expires_at)
    VALUES ('owner', 'Prod', 'alice', 'owner', 'view', '${PAST}'),
           ('owner', 'Prod', 'bob', 'owner', 'view', '${FUTURE}');
  `);
  const changed = vi.fn();
  const told = vi.spyOn(userEvents, "publishAll");
  const off = onAccessChanged(changed);
  await dropExpiredAccess();
  off();

  const left = (table: string) =>
    sqlite.prepare(`SELECT user_id FROM ${table}`).pluck().all();
  expect(left("host_access")).toEqual([]);
  expect(left("credential_access")).toEqual([]);
  expect(left("folder_access")).toEqual(["bob"]);
  expect(changed).toHaveBeenCalled();
  expect(told.mock.calls.map(([user]) => user).sort()).toEqual([
    "alice",
    "bob",
  ]);
  told.mockRestore();
});
